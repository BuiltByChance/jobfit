package com.jobfit.tracking;

import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;
import java.time.LocalDate;
import java.time.LocalDateTime;

@TableName("job_application")
class ApplicationRow {
    @TableId public Long id;
    public long accountId;
    public String referenceKey;
    public Long postingId;
    public String sourceType;
    public String title;
    public String company;
    public String city;
    public String jobType;
    public String sourceUrl;
    public LocalDate deadline;
    public String stage;
    public LocalDate appliedOn;
    public LocalDate followUp;
    public String resumeTitle;
    public String note;
    public int revision;
    public LocalDateTime updatedAt;

    record View(long id, int revision, Long postingId, String sourceType, String title,
                String company, String city, String jobType, String sourceUrl, LocalDate deadline,
                String stage, LocalDate appliedOn, LocalDate followUp, String resumeTitle, String note) {}

    View view() {
        return new View(id, revision, postingId, sourceType, title, company, city, jobType,
                sourceUrl, deadline, stage, appliedOn, followUp, resumeTitle, note);
    }
}
