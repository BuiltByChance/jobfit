package com.jobfit.jobs;

import com.baomidou.mybatisplus.core.conditions.query.QueryWrapper;
import com.jobfit.account.Accounts;
import com.jobfit.profile.Resume;
import com.jobfit.profile.ResumeService;
import java.security.Principal;
import java.util.Arrays;
import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.function.Function;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

@Service
class JobService {
    record Result(Job job, MatchEngine.Breakdown match, boolean saved) {}
    record Page(List<Result> items, int total, int page, int size, int savedCount) {}
    record Facets(List<String> cities, List<String> categories) {}
    record Options(List<String> cities, List<String> categories, Resume sample, long publicCount,
                   Map<String, Facets> bySource) {}

    private final JobMapper jobs;
    private final FavoriteMapper favorites;
    private final ResumeService resumes;
    private final Accounts accounts;

    JobService(JobMapper jobs, FavoriteMapper favorites, ResumeService resumes, Accounts accounts) {
        this.jobs = jobs;
        this.favorites = favorites;
        this.resumes = resumes;
        this.accounts = accounts;
    }

    @Transactional(readOnly = true)
    Options options() {
        var rows = jobs.filterOptions();
        var all = facets(rows, "all");
        long count = jobs.selectCount(new QueryWrapper<JobRow>().isNotNull("source_url"));
        return new Options(all.cities(), all.categories(), Resume.sample(), count, Map.of(
                "public", facets(rows, "public"),
                "sample", facets(rows, "sample"),
                "custom", facets(rows, "custom")));
    }

    private Facets facets(List<JobMapper.FilterRow> rows, String source) {
        var subset = rows.stream().filter(r -> source.equals("all") || source.equals(r.origin())).toList();
        var cities = subset.stream().flatMap(r -> Arrays.stream(r.city().split("、")))
                .distinct().sorted().toList();
        var categories = subset.stream().map(JobMapper.FilterRow::category).distinct().sorted().toList();
        return new Facets(cities, categories);
    }

    Job get(long id) {
        var row = jobs.selectById(id);
        if (row == null) throw missing();
        return row.view();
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
        Function<JobRow, Result> result = row -> {
            var job = row.view();
            return new Result(job, MatchEngine.evaluate(resume, job), ids.contains(job.id()));
        };
        if ("salary".equals(search.sort()) || "newest".equals(search.sort())) {
            int count = Math.toIntExact(jobs.selectCount(query));
            if ("salary".equals(search.sort())) query.orderByDesc("salary_max");
            query.orderByDesc("id").last("LIMIT " + size + " OFFSET " + offset);
            return new Page(jobs.selectList(query).stream().map(result).toList(), count, page, size, ids.size());
        }

        // For the demo catalog, calculate exact scores after filtering and before paging.
        var candidates = jobs.selectList(query.orderByDesc("id"));
        var ranked = candidates.stream().map(result)
                .sorted(Comparator.comparingInt((Result item) -> item.match().total()).reversed())
                .skip(offset).limit(size).toList();
        return new Page(ranked, candidates.size(), page, size, ids.size());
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
