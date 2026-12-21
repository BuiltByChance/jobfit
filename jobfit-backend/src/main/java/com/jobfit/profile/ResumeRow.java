package com.jobfit.profile;

import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;
import java.util.List;

@TableName("candidate_resume")
class ResumeRow {
    @TableId public Long id;
    public long accountId;
    public String title;
    public String targetRole;
    public String city;
    public int expectedSalary;
    public String education;
    public int experienceMonths;
    public String skills;
    public String projectText;

    Resume view() {
        return new Resume(id, title, targetRole, city, expectedSalary, education, experienceMonths,
                skills.isEmpty() ? List.of() : List.of(skills.split(",")), projectText);
    }
}
