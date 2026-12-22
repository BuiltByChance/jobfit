package com.jobfit.jobs;

/** One set of amount rules for administrator forms and reviewed imports. */
final class JobSalary {
    private JobSalary() {}

    static String error(String unit, Integer min, Integer max) {
        if ("NEGOTIABLE".equals(unit) || "UNKNOWN".equals(unit)) {
            return min == null && max == null ? null : "面议或未披露的岗位不能填写薪资金额";
        }
        if (!"MONTH".equals(unit) && !"DAY".equals(unit)) {
            return "计薪单位请选择月薪、日薪、面议或未披露";
        }
        if (min == null || max == null) return "请同时填写薪资下限和上限";
        if (min < 1 || min > 200000 || max < 1 || max > 200000) {
            return "薪资请输入 1 到 200000 之间的整数";
        }
        return min > max ? "薪资下限不能高于上限" : null;
    }
}
