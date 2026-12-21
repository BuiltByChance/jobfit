package com.jobfit.jobs;

import com.baomidou.mybatisplus.core.conditions.query.QueryWrapper;
import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.jobfit.profile.Qualifications;
import jakarta.validation.Validator;
import jakarta.validation.constraints.*;
import java.io.IOException;
import java.net.URI;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.LocalDate;
import java.util.List;
import java.util.Set;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;

/** Local, opt-in import of manually reviewed metadata. No external requests are made. */
@Component
class SourceImporter implements ApplicationRunner {
    private static final Logger LOG = LoggerFactory.getLogger(SourceImporter.class);
    private static final Set<String> SITES = Set.of("www.shixiseng.com", "www.nowcoder.com", "talent.baidu.com");

    record Source(
            @NotBlank @Size(max = 80) String title,
            @NotBlank @Size(max = 60) String company,
            @NotBlank @Size(max = 32) String category,
            @NotBlank @Size(max = 24) String city,
            @NotBlank @Pattern(regexp = "实习|校招") String jobType,
            @NotBlank @Pattern(regexp = "MONTH|DAY|NEGOTIABLE|UNKNOWN") String salaryUnit,
            @Min(1) @Max(200000) Integer salaryMin,
            @Min(1) @Max(200000) Integer salaryMax,
            @NotBlank String education,
            @NotEmpty List<String> skills,
            @NotBlank @Size(max = 3000) String description,
            @NotBlank @Size(max = 30) String sourceName,
            @NotBlank @Size(max = 450) String sourceUrl,
            @NotNull LocalDate checkedOn,
            LocalDate deadline) {

        JobRow row() {
            URI url = URI.create(sourceUrl);
            if (!"https".equals(url.getScheme()) || url.getHost() == null || !SITES.contains(url.getHost())
                    || url.getUserInfo() != null || url.getPort() != -1) {
                throw new IllegalArgumentException("不受支持的来源网址");
            }
            boolean priced = salaryUnit.equals("DAY") || salaryUnit.equals("MONTH");
            if ((priced && (salaryMin == null || salaryMax == null || salaryMax < salaryMin))
                    || (!priced && (salaryMin != null || salaryMax != null))) {
                throw new IllegalArgumentException("薪资区间和计薪单位不一致");
            }
            if (deadline != null && deadline.isBefore(checkedOn)) {
                throw new IllegalArgumentException("核对时该岗位已到期");
            }
            JobRow row = new JobRow();
            row.title = title.strip();
            row.company = company.strip();
            row.industry = "";
            row.category = category.strip();
            row.city = city.strip();
            row.jobType = jobType;
            row.salaryUnit = salaryUnit;
            row.salaryMin = salaryMin;
            row.salaryMax = salaryMax;
            row.education = Qualifications.education(education);
            row.skills = String.join(",", Qualifications.normalizeSkills(skills));
            row.description = description.strip();
            row.sourceName = sourceName.strip();
            row.sourceUrl = sourceUrl;
            row.checkedOn = checkedOn;
            row.deadline = deadline;
            return row;
        }
    }

    private final ObjectMapper json;
    private final JobMapper jobs;
    private final Validator validator;
    private final String file;

    SourceImporter(ObjectMapper json, JobMapper jobs, Validator validator, @Value("${JOBFIT_IMPORT_FILE:}") String file) {
        this.json = json;
        this.jobs = jobs;
        this.validator = validator;
        this.file = file;
    }

    @Override
    @Transactional
    public void run(ApplicationArguments args) throws IOException {
        if (file.isBlank()) return;
        List<Source> records = json.readValue(Files.readString(Path.of(file)), new TypeReference<>() {});
        int changed = 0;
        for (var source : records) {
            if (validator.validate(source).size() > 0) throw new IllegalArgumentException("岗位记录字段格式错误");
            var row = source.row();
            var existing = jobs.selectOne(new QueryWrapper<JobRow>().eq("source_url", row.sourceUrl));
            if (existing == null) {
                jobs.insert(row);
            } else if (row.checkedOn.isAfter(existing.checkedOn)) {
                row.id = existing.id;
                jobs.updateById(row);
            } else continue;
            changed++;
        }
        LOG.info("核对 {} 条来源记录，新增或更新 {} 条", records.size(), changed);
    }
}
