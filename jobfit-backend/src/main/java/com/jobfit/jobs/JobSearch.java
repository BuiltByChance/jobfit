package com.jobfit.jobs;

import com.baomidou.mybatisplus.core.conditions.query.QueryWrapper;
import com.jobfit.profile.Qualifications;
import jakarta.validation.constraints.*;
import java.util.Set;

record JobSearch(
        @Size(max = 80) String q, @Size(max = 24) String city, @Size(max = 32) String category,
        @Pattern(regexp = "校招|实习|", message = "招聘类型请选择校招或实习") String type,
        @Pattern(regexp = "board|public|sample|custom|all", message = "请选择有效的岗位来源") String source,
        @Pattern(regexp = "MONTH|DAY|NEGOTIABLE|UNKNOWN", message = "计薪单位请选择月薪、日薪、面议或未披露") String unit,
        @Min(value = 0, message = "最低薪资不能低于 {value} 元")
        @Max(value = 200000, message = "最低薪资不能超过 {value} 元") Integer minSalary,
        @Min(value = 0, message = "最高薪资不能低于 {value} 元")
        @Max(value = 200000, message = "最高薪资不能超过 {value} 元") Integer maxSalary,
        @Min(0) Long resumeId, Boolean saved,
        @Pattern(regexp = "match|newest|salary|relevance|bm25f", message = "请选择有效的排序方式") String sort,
        @Min(1) @Max(1000000) Integer page, @Min(1) @Max(50) Integer size,
        Boolean tagged) {

    private static final Set<String> PRICED = Set.of("MONTH", "DAY");

    /** Only numeric filters and salary order require a comparable unit. */
    String effectiveUnit() {
        if (minSalary != null
                || maxSalary != null
                || "salary".equals(sort)) {
            if (unit == null) {
                return "MONTH";
            }
            if (!PRICED.contains(unit)) {
                throw Qualifications.invalid("薪资区间和排序需要明确日薪或月薪");
            }
        }
        return unit;
    }

    QueryWrapper<JobRow> sourceScope() {
        QueryWrapper<JobRow> query = new QueryWrapper<>();
        if ("board".equals(source)) query.apply("1 = 0");
        if ("public".equals(source)) query.isNotNull("source_url");
        if ("sample".equals(source)) query.eq("is_sample", true);
        if ("custom".equals(source)) query.eq("is_sample", false).isNull("source_url");
        return query;
    }

    java.util.function.Predicate<Job> boardFilter() {
        if (minSalary != null && maxSalary != null && minSalary > maxSalary) {
            throw Qualifications.invalid("薪资区间有误，请调整筛选条件");
        }
        String pay = effectiveUnit();
        if (pay != null && !"UNKNOWN".equals(pay)) return job -> false;
        String location = city == null ? "" : city.strip();
        return job -> (tagged == null || tagged == !job.skills().isEmpty())
                && (type == null || type.isBlank() || type.equals(job.jobType()))
                && (category == null || category.isBlank() || category.strip().equals(job.category()))
                && (location.isEmpty() || java.util.Arrays.asList(job.city().split("、")).contains(location));
    }

    QueryWrapper<JobRow> filter(Set<Long> favorites) {
        if (minSalary != null && maxSalary != null && minSalary > maxSalary) {
            throw Qualifications.invalid("薪资区间有误，请调整筛选条件");
        }
        QueryWrapper<JobRow> query = sourceScope();
        if (city != null && !city.isBlank()) {
            query.apply("CONCAT('、', city, '、') LIKE {0} ESCAPE '!'", "%、" + escaped(city.strip()) + "、%");
        }
        String salaryUnit = effectiveUnit();
        if (salaryUnit != null) query.eq("salary_unit", salaryUnit);
        if (category != null && !category.isBlank()) query.eq("category", category.strip());
        if (type != null && !type.isBlank()) query.eq("job_type", type);
        // Inclusive salary ranges overlap at a shared end point.
        if (minSalary != null) query.ge("salary_max", minSalary);
        if (maxSalary != null) query.le("salary_min", maxSalary);
        if (Boolean.TRUE.equals(saved)) {
            if (favorites.isEmpty()) query.apply("1 = 0");
            else query.in("id", favorites);
        }
        return query;
    }

    private String escaped(String text) {
        return text.replace("!", "!!").replace("_", "!_").replace("%", "!%");
    }
}
