package com.jobfit.tracking;

import com.baomidou.mybatisplus.core.conditions.query.QueryWrapper;
import com.baomidou.mybatisplus.core.conditions.update.UpdateWrapper;
import com.jobfit.account.Accounts;
import com.jobfit.jobs.JobService;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.security.Principal;
import java.util.HexFormat;
import java.util.List;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

import static com.jobfit.profile.Qualifications.invalid;

@Service
class ApplicationService {
    private final ApplicationMapper mapper;
    private final Accounts accounts;
    private final JobService jobs;

    ApplicationService(ApplicationMapper mapper, Accounts accounts, JobService jobs) {
        this.mapper = mapper;
        this.accounts = accounts;
        this.jobs = jobs;
    }

    List<ApplicationRow.View> list(Principal principal) {
        return mapper.selectList(owned(accounts.current(principal).id()).orderByDesc("updated_at", "id"))
                .stream().map(ApplicationRow::view).toList();
    }

    record Status(Long postingId, String sourceUrl, String stage) {}

    /** Listing badges need only the two possible lookup keys and the current stage. */
    List<Status> statuses(Principal principal) {
        return mapper.selectList(owned(accounts.current(principal).id()).select("posting_id", "source_url", "stage"))
                .stream().map(row -> new Status(row.postingId, row.sourceUrl, row.stage)).toList();
    }

    @Transactional
    ApplicationRow.View add(Principal principal, ApplicationInput.Create form) {
        if ((form.postingId() == null) == (form.listing() == null)) {
            throw invalid("请提供一个岗位来源");
        }
        var row = new ApplicationRow();
        row.accountId = accounts.current(principal).id();
        if (form.postingId() != null) {
            // Resolve the job from the server's catalog or the owner's saved snapshot.
            var job = jobs.forAccount(form.postingId(), principal);
            row.postingId = job.id();
            row.title = job.title();
            row.company = job.company();
            row.city = job.city();
            row.jobType = job.jobType();
            row.sourceUrl = job.sourceUrl();
            row.sourceType = job.sample() ? "SAMPLE" : job.sourceUrl() == null ? "CUSTOM" : "PUBLIC";
            row.deadline = job.deadline();
        } else {
            form.listing().assign(row);
        }
        row.referenceKey = row.sourceUrl == null ? "job:" + row.postingId : linkKey(row.sourceUrl);
        row.revision = 1;
        form.progress().assign(row);
        try {
            mapper.insert(row);
        } catch (DuplicateKeyException ex) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "已经记录过该岗位，请在投递记录中更新");
        }
        return row.view();
    }

    @Transactional
    ApplicationRow.View update(Principal principal, long id, ApplicationInput.Edit form) {
        long owner = accounts.current(principal).id();
        var row = mapper.selectOne(owned(owner).eq("id", id));
        if (row == null) throw missing();
        form.progress().assign(row);
        if (row.revision != form.revision()) throw stale();
        // Explicit SET also clears optional dates when a user empties the inputs.
        int changed = mapper.update(null, new UpdateWrapper<ApplicationRow>()
                .eq("id", id).eq("account_id", owner).eq("revision", row.revision)
                .set("stage", row.stage).set("applied_on", row.appliedOn)
                .set("follow_up", row.followUp).set("resume_title", row.resumeTitle)
                .set("note", row.note).set("revision", row.revision + 1)
                .setSql("updated_at = CURRENT_TIMESTAMP(3)"));
        if (changed != 1) throw stale();
        row.revision++;
        return row.view();
    }

    @Transactional
    void remove(Principal principal, long id, int revision) {
        long owner = accounts.current(principal).id();
        if (mapper.delete(owned(owner).eq("id", id).eq("revision", revision)) == 0) {
            if (mapper.exists(owned(owner).eq("id", id))) throw stale();
            throw missing();
        }
    }

    private QueryWrapper<ApplicationRow> owned(long owner) {
        return new QueryWrapper<ApplicationRow>().eq("account_id", owner);
    }

    private String linkKey(String url) {
        // A fixed-length fingerprint keeps long, case-sensitive URLs out of the unique index.
        try {
            byte[] bytes = MessageDigest.getInstance("SHA-256").digest(url.getBytes(StandardCharsets.UTF_8));
            return "url:" + HexFormat.of().formatHex(bytes);
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }

    private ResponseStatusException stale() {
        return new ResponseStatusException(HttpStatus.CONFLICT, "这条记录已有更新，请刷新后重试");
    }

    private ResponseStatusException missing() {
        return new ResponseStatusException(HttpStatus.NOT_FOUND, "找不到这条投递记录");
    }
}
