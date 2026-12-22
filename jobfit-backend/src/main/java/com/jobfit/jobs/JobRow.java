package com.jobfit.jobs;

import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableField;
import com.baomidou.mybatisplus.annotation.FieldStrategy;
import com.baomidou.mybatisplus.annotation.TableName;
import java.util.List;
import java.time.LocalDate;

@TableName("job_posting")
class JobRow {
    @TableId public Long id;
    public String title;
    public String company;
    public String industry;
    public String category;
    public String city;
    public String jobType;
    @TableField(updateStrategy = FieldStrategy.ALWAYS) public Integer salaryMin;
    @TableField(updateStrategy = FieldStrategy.ALWAYS) public Integer salaryMax;
    public String salaryUnit = "MONTH";
    public String sourceName;
    public String sourceUrl;
    public LocalDate checkedOn;
    @TableField(updateStrategy = FieldStrategy.ALWAYS) public LocalDate deadline;
    public String education;
    @TableField(updateStrategy = FieldStrategy.ALWAYS) public Integer experienceMonths;
    public String skills;
    public String description;
    public boolean isSample;

    Job view() {
        return new Job(id, title, company, industry, category, city, jobType, salaryMin, salaryMax,
                education, experienceMonths, skills.isEmpty() ? List.of() : List.of(skills.split(",")),
                description, isSample, salaryUnit, sourceName, sourceUrl, checkedOn, deadline);
    }
}
