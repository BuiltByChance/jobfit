package com.jobfit.jobs;

import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;
import java.util.List;

@TableName("job_posting")
class JobRow {
    @TableId public Long id;
    public String title;
    public String company;
    public String industry;
    public String category;
    public String city;
    public String jobType;
    public int salaryMin;
    public int salaryMax;
    public String education;
    public int experienceMonths;
    public String skills;
    public String description;
    public boolean isSample;

    Job view() {
        return new Job(id, title, company, industry, category, city, jobType, salaryMin, salaryMax,
                education, experienceMonths, skills.isEmpty() ? List.of() : List.of(skills.split(",")),
                description, isSample);
    }
}
