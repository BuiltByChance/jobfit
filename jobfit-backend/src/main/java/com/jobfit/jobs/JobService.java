package com.jobfit.jobs;

import com.baomidou.mybatisplus.core.conditions.query.QueryWrapper;
import com.fasterxml.jackson.annotation.JsonInclude;
import com.jobfit.account.Accounts;
import com.jobfit.profile.Resume;
import com.jobfit.profile.ResumeService;
import com.jobfit.profile.SkillDictionary;
import java.security.Principal;
import java.util.Arrays;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.Objects;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

@Service
public class JobService {
    @JsonInclude(JsonInclude.Include.NON_NULL)
    record Result(Job job, MatchEngine.Breakdown match, boolean saved,
                  List<KeywordSearch.Hit> hits, Number relevance, List<DiscoveryRanker.Term> evidence) {}
    @JsonInclude(JsonInclude.Include.NON_NULL)
    record Page(List<Result> items, int total, int page, int size, int savedCount,
                DiscoveryRanker.Summary ranking, String boardBatch) {
        Page(List<Result> items, int total, int page, int size, int savedCount) {
            this(items, total, page, size, savedCount, null, null);
        }
    }
    record Version(long id, String title, MatchEngine.Breakdown match) {
        static Version score(Resume resume, Job job) {
            return new Version(resume.id(), resume.title(), MatchEngine.evaluate(resume, job));
        }
    }
    record Comparison(long jobId, String title, String company, Version base, Version other) {}
    record Facets(List<String> cities, List<String> categories) {}
    @JsonInclude(JsonInclude.Include.NON_NULL)
    record Options(List<String> cities, List<String> categories, Resume sample, long publicCount,
                   Map<String, Facets> bySource, List<SkillDictionary.Entry> skillDictionary,
                   boolean bm25f, JobBoard.Info board, BoardCatalog.Update boardUpdate) {}

    private final JobMapper jobs;
    private final FavoriteMapper favorites;
    private final ResumeService resumes;
    private final Accounts accounts;
    private final DiscoveryRanker ranker;
    private final BoardCatalog boards;

    JobService(JobMapper jobs, FavoriteMapper favorites, ResumeService resumes, Accounts accounts,
               DiscoveryRanker ranker, BoardCatalog boards) {
        this.jobs = jobs;
        this.favorites = favorites;
        this.resumes = resumes;
        this.accounts = accounts;
        this.ranker = ranker;
        this.boards = boards;
    }

    @Transactional(readOnly = true)
    Options options() {
        var board = boards.current();
        var rows = jobs.filterOptions();
        var all = facets(rows, "all");
        long count = jobs.selectCount(new QueryWrapper<JobRow>().isNotNull("source_url"));
        return new Options(union(all.cities(), board.facets().cities()),
                union(all.categories(), board.facets().categories()), Resume.sample(), count, Map.of(
                "board", board.facets(),
                "public", facets(rows, "public"),
                "sample", facets(rows, "sample"),
                "custom", facets(rows, "custom")), SkillDictionary.TERMS, ranker.enabled(), board.info(),
                boards.update());
    }

    private List<String> union(List<String> first, List<String> second) {
        return java.util.stream.Stream.concat(first.stream(), second.stream()).distinct().sorted().toList();
    }

    private Facets facets(List<JobMapper.FilterRow> rows, String source) {
        var subset = rows.stream().filter(r -> source.equals("all") || source.equals(r.origin())).toList();
        var cities = subset.stream().flatMap(r -> Arrays.stream(r.city().split("、")))
                .distinct().sorted().toList();
        var categories = subset.stream().map(JobMapper.FilterRow::category).distinct().sorted().toList();
        return new Facets(cities, categories);
    }

    public Job get(long id) {
        return get(id, boards.current());
    }

    private Job get(long id, JobBoard board) {
        if (JobBoard.isBoard(id)) {
            Job current = board.lookup(id);
            if (current == null) throw missing();
            return current;
        }
        var row = jobs.selectById(id);
        if (row == null) throw missing();
        return row.view();
    }

    /** Retired entries remain available only via the owner's saved snapshot. */
    public Job forAccount(long id, Principal principal) {
        var board = boards.current();
        if (JobBoard.isBoard(id) && board.lookup(id) == null && principal != null) {
            String saved = favorites.archived(accounts.current(principal).id(), id);
            if (saved != null) return board.resolve(id, saved);
        }
        return get(id, board);
    }

    private Set<Long> savedIds(Principal principal) {
        return principal == null ? Set.of() : Set.copyOf(favorites.ids(accounts.current(principal).id()));
    }

    @Transactional(readOnly = true)
    Result single(long id, long resumeId, Principal principal) {
        var job = forAccount(id, principal);
        return result(job, resumes.find(resumeId, principal), savedIds(principal), null);
    }

    @Transactional(readOnly = true)
    Comparison compare(long jobId, long base, long other, Principal principal) {
        if (jobId <= 0 || base < 0 || other < 0 || base == other) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "请选择有效岗位和两份不同的简历");
        }
        Job job = forAccount(jobId, principal);
        // Score the same job snapshot twice, even when it is outside the other resume's top page.
        var left = resumes.find(base, principal);
        var right = resumes.find(other, principal);
        return new Comparison(job.id(), job.title(), job.company(),
                Version.score(left, job), Version.score(right, job));
    }

    // Read both ID sets in one snapshot. Release the database connection before invoking Python.
    @Transactional(readOnly = true, isolation = org.springframework.transaction.annotation.Isolation.REPEATABLE_READ)
    DiscoveryRanker.Scope discovery(JobSearch search, Principal principal) {
        if (Boolean.TRUE.equals(search.saved())) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "BM25F 仅用于岗位发现");
        }
        Resume resume = resumes.find(search.resumeId() == null ? 0 : search.resumeId(), principal);
        Set<Long> ids = savedIds(principal);
        if (!ranker.enabled()) throw DiscoveryRanker.unavailable();
        var board = boards.current();
        if (usesBoard(search, board)) {
            var eligible = board.all().stream().filter(search.boardFilter()).map(Job::id).toList();
            return new DiscoveryRanker.Scope(board.all(), eligible, resume, ids, board.version(), board.batch());
        }
        if (board.present() && "all".equals(search.source())) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "使用 BM25F 时请选定一个岗位来源");
        }
        var corpus = search.sourceScope();
        var subset = search.filter(Set.of());
        if (search.source() == null && jobs.exists(new QueryWrapper<JobRow>().isNotNull("source_url"))) {
            corpus.eq("is_sample", false);
            subset.eq("is_sample", false);
        }
        if (jobs.selectCount(corpus) > DiscoveryRanker.MAX_JOBS) throw DiscoveryRanker.unavailable();
        var all = jobs.selectList(corpus.orderByAsc("id")).stream().map(JobRow::view).toList();
        var eligible = jobs.selectList(subset.select("id").orderByAsc("id")).stream().map(r -> r.id).toList();
        return new DiscoveryRanker.Scope(all, eligible, resume, ids, null, null);
    }

    private boolean usesBoard(JobSearch search, JobBoard board) {
        return "board".equals(search.source()) || (board.present() && search.source() == null
                && !Boolean.TRUE.equals(search.saved()));
    }

    @Transactional(readOnly = true)
    Page search(JobSearch search, Principal principal) {
        if (Boolean.TRUE.equals(search.saved()) && principal == null) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "请先登录以查看收藏");
        }
        Resume resume = resumes.find(search.resumeId() == null ? 0 : search.resumeId(), principal);
        Set<Long> ids = savedIds(principal);
        boolean saved = Boolean.TRUE.equals(search.saved());
        int size = search.size() == null ? 8 : search.size();
        int page = search.page() == null ? 1 : search.page();
        var keywords = search.q() == null || search.q().isBlank() ? null : new KeywordSearch(search.q());
        var board = boards.current();
        if (!saved && usesBoard(search, board)) {
            return boardPage(board, search, resume, ids, keywords, page, size);
        }
        boolean includeBoard = usesBoard(search, board) || search.source() == null || "all".equals(search.source());
        var ordinaryIds = saved ? ids.stream().filter(id -> !JobBoard.isBoard(id))
                .collect(java.util.stream.Collectors.toSet()) : Set.<Long>of();
        var query = search.filter(ordinaryIds);
        if (search.source() == null && !Boolean.TRUE.equals(search.saved())
                && jobs.exists(new QueryWrapper<JobRow>().isNotNull("source_url"))) {
            query.eq("is_sample", false);
        }
        int offset = (page - 1) * size;
        if (!includeBoard && keywords == null && ("salary".equals(search.sort()) || "newest".equals(search.sort()))) {
            int count = Math.toIntExact(jobs.selectCount(query));
            if ("salary".equals(search.sort())) query.orderByDesc("salary_max");
            query.orderByDesc("id").last("LIMIT " + size + " OFFSET " + offset);
            return new Page(jobs.selectList(query).stream().map(row -> result(row.view(), resume, ids, null)).toList(),
                    count, page, size, ids.size());
        }

        // Mixed sources and saved jobs share the same token rules on H2 and MySQL.
        var combined = new ArrayList<>(jobs.selectList(query).stream().map(JobRow::view).toList());
        if (includeBoard) {
            var matching = search.boardFilter();
            if (saved) {
                for (var item : favorites.board(accounts.current(principal).id())) {
                    var job = board.resolve(item.jobId(), item.snapshot());
                    if (matching.test(job)) combined.add(job);
                }
            } else board.all().stream().filter(matching).forEach(combined::add);
        }
        var scorer = new MatchEngine.BoardScorer(resume);
        var candidates = combined.stream().map(job -> result(job, resume, ids, keywords, scorer))
                .filter(Objects::nonNull).toList();
        var newest = Comparator.comparing((Result item) -> item.job().checkedOn(),
                Comparator.nullsLast(Comparator.reverseOrder())).thenComparing(
                Comparator.comparingLong((Result item) -> item.job().id()).reversed());
        var byMatch = Comparator.comparingInt((Result item) -> item.match().order()).reversed().thenComparing(newest);
        var order = switch (search.sort() == null ? "match" : search.sort()) {
            case "newest" -> newest;
            case "salary" -> Comparator.comparingInt((Result item) -> item.job().salaryMax()).reversed().thenComparing(newest);
            case "relevance" -> Comparator.comparingDouble((Result r) -> r.relevance().doubleValue())
                    .reversed().thenComparing(byMatch);
            default -> byMatch;
        };
        var ranked = candidates.stream().sorted(order).skip(offset).limit(size).toList();
        return new Page(ranked, candidates.size(), page, size, ids.size(), null, includeBoard ? board.batch() : null);
    }

    private record Scored(Job job, KeywordSearch.Evidence evidence, int order) {}

    private Page boardPage(JobBoard board, JobSearch search, Resume resume, Set<Long> ids, KeywordSearch keywords,
                           int page, int size) {
        var scorer = new MatchEngine.BoardScorer(resume);
        var matching = search.boardFilter();
        boolean newest = "newest".equals(search.sort());
        var hits = new ArrayList<Scored>();
        var empty = new KeywordSearch.Evidence(0, List.of());
        for (Job job : board.all()) {
            if (!matching.test(job)) continue;
            var evidence = keywords == null ? empty : board.evidence(keywords, job);
            if (evidence != null) hits.add(new Scored(job, evidence, newest ? 0 : scorer.order(job)));
        }
        if (!newest) {
            var order = Comparator.comparingInt(Scored::order).reversed();
            if ("relevance".equals(search.sort())) {
                order = Comparator.comparingInt((Scored h) -> h.evidence().weight()).reversed().thenComparing(order);
            }
            hits.sort(order);
        }
        var items = hits.stream().skip((long) (page - 1) * size).limit(size)
                .map(h -> new Result(h.job(), scorer.score(h.job()), ids.contains(h.job().id()),
                        h.evidence().hits(), h.evidence().weight(), null)).toList();
        return new Page(items, hits.size(), page, size, ids.size(), null, board.batch());
    }

    private Result result(Job job, Resume resume, Set<Long> ids, KeywordSearch keywords) {
        return result(job, resume, ids, keywords, new MatchEngine.BoardScorer(resume));
    }

    private Result result(Job job, Resume resume, Set<Long> ids, KeywordSearch keywords, MatchEngine.BoardScorer scorer) {
        var evidence = keywords == null ? new KeywordSearch.Evidence(0, List.of()) : keywords.evaluate(job);
        if (evidence == null) return null;
        return new Result(job, job.board() ? scorer.score(job) : MatchEngine.evaluate(resume, job), ids.contains(job.id()),
                evidence.hits(), evidence.weight(), null);
    }

    Job create(JobInput form) {
        var row = form.toRow();
        jobs.insert(row);
        return row.view();
    }

    @Transactional
    Job edit(long id, JobInput form) {
        var existing = get(id);
        if (existing.sourceUrl() != null) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "外部来源岗位请通过核对后的资料更新");
        }
        if (form.salaryUnit() == null && !"MONTH".equals(existing.salaryUnit())) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "编辑非月薪岗位时请明确选择计薪单位");
        }
        var row = form.toRow();
        row.id = id;
        row.isSample = existing.sample();
        if (jobs.updateById(row) == 0) throw missing();
        return row.view();
    }

    void delete(long id) {
        if (jobs.deleteById(id) == 0) throw missing();
    }

    void save(long jobId, Principal principal) {
        long owner = accounts.current(principal).id();
        try {
            if (JobBoard.isBoard(jobId)) {
                String snapshot = boards.current().snapshot(jobId);
                if (snapshot == null) throw missing();
                favorites.saveBoard(owner, jobId, snapshot);
            } else favorites.save(owner, jobId);
        } catch (DuplicateKeyException alreadySaved) {
            // A retried PUT is idempotent.
        } catch (DataIntegrityViolationException noJob) {
            throw missing();
        }
    }

    void remove(long jobId, Principal principal) {
        long owner = accounts.current(principal).id();
        if (JobBoard.isBoard(jobId)) favorites.removeBoard(owner, jobId);
        else favorites.remove(owner, jobId);
    }

    private ResponseStatusException missing() {
        return new ResponseStatusException(HttpStatus.NOT_FOUND, "岗位不存在或已下架");
    }
}
