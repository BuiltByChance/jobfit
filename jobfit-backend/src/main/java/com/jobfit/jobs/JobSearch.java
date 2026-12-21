package com.jobfit.jobs;

import com.baomidou.mybatisplus.core.conditions.query.QueryWrapper;
import com.jobfit.profile.Qualifications;
import jakarta.validation.constraints.*;
import java.util.Locale;
import java.util.Set;

record JobSearch(
        @Size(max = 80) String q, @Size(max = 24) String city, @Size(max = 32) String category,
        @Pattern(regexp = "校招|实习|") String type,
        @Min(0) @Max(200000) Integer minSalary, @Min(0) @Max(200000) Integer maxSalary,
        @Min(0) Long resumeId, Boolean saved, @Pattern(regexp = "match|newest|salary") String sort,
        @Min(1) @Max(1000000) Integer page, @Min(1) @Max(50) Integer size) {

    QueryWrapper<JobRow> filter(Set<Long> favorites) {
        if (minSalary != null && maxSalary != null && minSalary > maxSalary) {
            throw Qualifications.invalid("薪资区间有误，请调整筛选条件");
        }
        QueryWrapper<JobRow> query = new QueryWrapper<>();
        if (city != null && !city.isBlank()) query.eq("city", city.strip());
        if (category != null && !category.isBlank()) query.eq("category", category.strip());
        if (type != null && !type.isBlank()) query.eq("job_type", type);
        // Inclusive salary ranges overlap at a shared end point.
        if (minSalary != null) query.ge("salary_max", minSalary);
        if (maxSalary != null) query.le("salary_min", maxSalary);
        if (Boolean.TRUE.equals(saved)) {
            if (favorites.isEmpty()) query.apply("1 = 0");
            else query.in("id", favorites);
        }
        if (q != null && !q.isBlank()) {
            for (String token : q.strip().toLowerCase(Locale.ROOT).split("\\s+")) {
                String keyword = "%" + token.replace("!", "!!").replace("_", "!_").replace("%", "!%") + "%";
                query.and(group -> group.apply("LOWER(title) LIKE {0} ESCAPE '!'", keyword)
                        .or().apply("LOWER(skills) LIKE {0} ESCAPE '!'", keyword)
                        .or().apply("LOWER(company) LIKE {0} ESCAPE '!'", keyword)
                        .or().apply("LOWER(city) LIKE {0} ESCAPE '!'", keyword)
                        .or().apply("LOWER(category) LIKE {0} ESCAPE '!'", keyword));
            }
        }
        return query;
    }
}
