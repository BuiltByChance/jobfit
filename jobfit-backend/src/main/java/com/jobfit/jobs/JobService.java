package com.jobfit.jobs;

import com.baomidou.mybatisplus.core.conditions.query.QueryWrapper;
import com.fasterxml.jackson.annotation.JsonInclude;
import com.jobfit.account.Accounts;
import com.jobfit.profile.Resume;
import com.jobfit.profile.ResumeService;
import com.jobfit.profile.SkillDictionary;
import java.security.Principal;
import java.util.Arrays;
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
                DiscoveryRanker.Summary ranking) {
        Page(List<Result> items, int total, int page, int size, int savedCount) {
            this(items, total, page, size, savedCount, null);
        }
    }
    record Version(long id, String title, MatchEngine.Breakdown match) {
        static Version score(Resume resume, Job job) {
            return new Version(resume.id(), resume.title(), MatchEngine.evaluate(resume, job));
        }
    }
    record Comparison(long jobId, String title, String company, Version base, Version other) {}
    record Facets(List<String> cities, List<String> categories) {}
    record Options(List<String> cities, List<String> categories, Resume sample, long publicCount,
                   Map<String, Facets> bySource, List<SkillDictionary.Entry> skillDictionary,
                   boolean bm25f) {}

    private final JobMapper jobs;
    private final FavoriteMapper favorites;
    private final ResumeService resumes;
    private final Accounts accounts;
    private final DiscoveryRanker ranker;

    JobService(JobMapper jobs, FavoriteMapper favorites, ResumeService resumes, Accounts accounts,
               DiscoveryRanker ranker) {
        this.jobs = jobs;
        this.favorites = favorites;
        this.resumes = resumes;
        this.accounts = accounts;
        this.ranker = ranker;
    }

    @Transactional(readOnly = true)
    Options options() {
        var rows = jobs.filterOptions();
        var all = facets(rows, "all");
        long count = jobs.selectCount(new QueryWrapper<JobRow>().isNotNull("source_url"));
        return new Options(all.cities(), all.categories(), Resume.sample(), count, Map.of(
                "public", facets(rows, "public"),
                "sample", facets(rows, "sample"),
                "custom", facets(rows, "custom")), SkillDictionary.TERMS, ranker.enabled());
    }

    private Facets facets(List<JobMapper.FilterRow> rows, String source) {
        var subset = rows.stream().filter(r -> source.equals("all") || source.equals(r.origin())).toList();
        var cities = subset.stream().flatMap(r -> Arrays.stream(r.city().split("、")))
                .distinct().sorted().toList();
        var categories = subset.stream().map(JobMapper.FilterRow::category).distinct().sorted().toList();
        return new Facets(cities, categories);
    }

    public Job get(long id) {
        var row = jobs.selectById(id);
        if (row == null) throw missing();
        return row.view();
    }

    @Transactional(readOnly = true)
    Comparison compare(long jobId, long base, long other, Principal principal) {
        if (jobId <= 0 || base < 0 || other < 0 || base == other) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "请选择有效岗位和两份不同的简历");
        }
        Job job = get(jobId);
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
        Set<Long> ids = principal == null ? Set.of() : Set.copyOf(favorites.ids(accounts.current(principal).id()));
        if (!ranker.enabled()) throw DiscoveryRanker.unavailable();
        var corpus = search.sourceScope();
        var subset = search.filter(Set.of());
        if (search.source() == null && jobs.exists(new QueryWrapper<JobRow>().isNotNull("source_url"))) {
            corpus.eq("is_sample", false);
            subset.eq("is_sample", false);
        }
        if (jobs.selectCount(corpus) > DiscoveryRanker.MAX_JOBS) throw DiscoveryRanker.unavailable();
        var all = jobs.selectList(corpus.orderByAsc("id")).stream().map(JobRow::view).toList();
        var eligible = jobs.selectList(subset.select("id").orderByAsc("id")).stream().map(r -> r.id).toList();
        return new DiscoveryRanker.Scope(all, eligible, resume, ids);
    }

    @Transactional(readOnly = true)
    Page search(JobSearch search, Principal principal) {
        if (Boolean.TRUE.equals(search.saved()) && principal == null) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "请先登录以查看收藏");
        }
        Resume resume = resumes.find(search.resumeId() == null ? 0 : search.resumeId(), principal);
        Set<Long> ids = principal == null ? Set.of() : Set.copyOf(favorites.ids(accounts.current(principal).id()));
        var query = search.filter(ids);
        if (search.source() == null && !Boolean.TRUE.equals(search.saved())
                && jobs.exists(new QueryWrapper<JobRow>().isNotNull("source_url"))) {
            query.eq("is_sample", false);
        }
        int size = search.size() == null ? 8 : search.size();
        int page = search.page() == null ? 1 : search.page();
        int offset = (page - 1) * size;
        var keywords = search.q() == null || search.q().isBlank() ? null : new KeywordSearch(search.q());
        if (keywords == null && ("salary".equals(search.sort()) || "newest".equals(search.sort()))) {
            int count = Math.toIntExact(jobs.selectCount(query));
            if ("salary".equals(search.sort())) query.orderByDesc("salary_max");
            query.orderByDesc("id").last("LIMIT " + size + " OFFSET " + offset);
            return new Page(jobs.selectList(query).stream().map(row -> result(row, resume, ids, null)).toList(),
                    count, page, size, ids.size());
        }

        // Small catalogs: apply the same Unicode and technology token rules on H2 and MySQL.
        var candidates = jobs.selectList(query).stream().map(row -> result(row, resume, ids, keywords))
                .filter(Objects::nonNull).toList();
        var newest = Comparator.comparingLong((Result item) -> item.job().id()).reversed();
        var byMatch = Comparator.comparingInt((Result item) -> item.match().total()).reversed().thenComparing(newest);
        var order = switch (search.sort() == null ? "match" : search.sort()) {
            case "newest" -> newest;
            case "salary" -> Comparator.comparingInt((Result item) -> item.job().salaryMax()).reversed().thenComparing(newest);
            case "relevance" -> Comparator.comparingDouble((Result r) -> r.relevance().doubleValue())
                    .reversed().thenComparing(byMatch);
            default -> byMatch;
        };
        var ranked = candidates.stream().sorted(order).skip(offset).limit(size).toList();
        return new Page(ranked, candidates.size(), page, size, ids.size());
    }

    private Result result(JobRow row, Resume resume, Set<Long> ids, KeywordSearch keywords) {
        var job = row.view();
        var evidence = keywords == null ? new KeywordSearch.Evidence(0, List.of()) : keywords.evaluate(job);
        if (evidence == null) return null;
        return new Result(job, MatchEngine.evaluate(resume, job), ids.contains(job.id()),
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
            favorites.save(owner, jobId);
        } catch (DuplicateKeyException alreadySaved) {
            // A retried PUT is idempotent.
        } catch (DataIntegrityViolationException noJob) {
            throw missing();
        }
    }

    void remove(long jobId, Principal principal) {
        favorites.remove(accounts.current(principal).id(), jobId);
    }

    private ResponseStatusException missing() {
        return new ResponseStatusException(HttpStatus.NOT_FOUND, "岗位不存在或已下架");
    }
}
