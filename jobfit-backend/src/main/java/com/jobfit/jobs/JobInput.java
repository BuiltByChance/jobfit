package com.jobfit.jobs;

import com.jobfit.profile.Qualifications;
import jakarta.validation.constraints.*;
import java.time.LocalDate;
import java.util.List;

record JobInput(
        @NotBlank @Size(max = 80) String title,
        @NotBlank @Size(max = 60) String company,
        @NotBlank @Size(max = 40) String industry,
        @NotBlank @Size(max = 32) String category,
        @NotBlank @Size(max = 24) String city,
        @NotBlank @Pattern(regexp = "校招|实习", message = "招聘类型需为校招或实习") String jobType,
        String salaryUnit,
        Integer salaryMin,
        Integer salaryMax,
        @NotBlank String education,
        @Min(value = 0, message = "经验月数不能小于 0")
        @Max(value = 600, message = "经验月数不能超过 600") Integer experienceMonths,
        LocalDate deadline,
        @NotEmpty(message = "至少填写一项技能") List<String> skills,
        @NotBlank @Size(max = 3000) String description) {

    JobRow toRow() {
        // Older clients can only create and edit monthly jobs.
        String unit = salaryUnit == null ? "MONTH" : salaryUnit;
        String problem = JobSalary.error(unit, salaryMin, salaryMax);
        if (problem != null) throw Qualifications.invalid(problem);
        if (deadline != null && (deadline.getYear() < 1000 || deadline.getYear() > 9999)) {
            throw Qualifications.invalid("截止日请使用四位年份");
        }
        var row = new JobRow();
        row.title = title.strip();
        row.company = company.strip();
        row.industry = industry.strip();
        row.category = category.strip();
        row.city = city.strip();
        row.jobType = jobType;
        row.salaryUnit = unit;
        row.salaryMin = salaryMin;
        row.salaryMax = salaryMax;
        row.education = Qualifications.education(education);
        row.experienceMonths = experienceMonths;
        row.deadline = deadline;
        row.skills = String.join(",", Qualifications.normalizeSkills(skills));
        row.description = description.strip();
        return row;
    }
}
