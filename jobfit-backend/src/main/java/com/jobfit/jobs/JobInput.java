package com.jobfit.jobs;

import com.jobfit.profile.Qualifications;
import jakarta.validation.constraints.*;
import java.util.List;

record JobInput(
        @NotBlank @Size(max = 80) String title,
        @NotBlank @Size(max = 60) String company,
        @NotBlank @Size(max = 40) String industry,
        @NotBlank @Size(max = 32) String category,
        @NotBlank @Size(max = 24) String city,
        @NotBlank @Pattern(regexp = "校招|实习", message = "招聘类型需为校招或实习") String jobType,
        @NotNull @Min(1) @Max(200000) Integer salaryMin,
        @NotNull @Min(1) @Max(200000) Integer salaryMax,
        @NotBlank String education,
        @NotNull @Min(0) @Max(600) Integer experienceMonths,
        @NotEmpty(message = "至少填写一项技能") List<String> skills,
        @NotBlank @Size(max = 3000) String description) {

    JobRow toRow() {
        if (salaryMin > salaryMax) throw Qualifications.invalid("薪资下限不能高于上限");
        var row = new JobRow();
        row.title = title.strip();
        row.company = company.strip();
        row.industry = industry.strip();
        row.category = category.strip();
        row.city = city.strip();
        row.jobType = jobType;
        row.salaryMin = salaryMin;
        row.salaryMax = salaryMax;
        row.education = Qualifications.education(education);
        row.experienceMonths = experienceMonths;
        row.skills = String.join(",", Qualifications.normalizeSkills(skills));
        row.description = description.strip();
        return row;
    }
}
