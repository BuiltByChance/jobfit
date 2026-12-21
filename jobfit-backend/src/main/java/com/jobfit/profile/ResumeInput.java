package com.jobfit.profile;

import jakarta.validation.constraints.*;
import java.util.List;

public record ResumeInput(
        @NotBlank(message = "请填写简历名称") @Size(max = 60, message = "简历名称最多 60 字") String title,
        @NotBlank(message = "请填写目标岗位") @Size(max = 50, message = "目标岗位最多 50 字") String targetRole,
        @NotNull @Size(max = 24, message = "城市名称最多 24 字") String city,
        @NotNull @Min(0) @Max(200000) Integer expectedSalary,
        @NotBlank String education,
        @NotNull @Min(0) @Max(600) Integer experienceMonths,
        @NotNull List<String> skills,
        @NotNull @Size(max = 3000, message = "项目经历最多 3000 字") String projectText) {

    ResumeRow toRow(long owner) {
        var result = new ResumeRow();
        result.accountId = owner;
        result.title = title.strip();
        result.targetRole = targetRole.strip();
        result.city = city.strip();
        result.education = Qualifications.education(education);
        if ("不限".equals(education)) throw Qualifications.invalid("请填写你的学历");
        result.experienceMonths = experienceMonths;
        result.expectedSalary = expectedSalary;
        result.skills = String.join(",", Qualifications.normalizeSkills(skills));
        result.projectText = projectText.strip();
        return result;
    }
}
