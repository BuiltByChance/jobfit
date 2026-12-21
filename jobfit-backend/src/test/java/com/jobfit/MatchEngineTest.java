package com.jobfit;

import com.jobfit.jobs.Job;
import com.jobfit.jobs.MatchEngine;
import com.jobfit.profile.Resume;
import java.util.List;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.*;

class MatchEngineTest {
    private Job job(String city, int upper, String degree, int months, List<String> skills) {
        return new Job(1, "后端工程师", "测试公司", "软件", "后端", city, "校招", 5500, upper,
                degree, months, skills, "", true, "MONTH", null, null, null, null);
    }

    @Test void inclusiveSalaryAndExperienceBoundaries() {
        for (int upper : new int[]{9999, 10000, 10001}) {
            for (int months : new int[]{5, 6, 7}) {
                var result = MatchEngine.evaluate(Resume.sample(), job("广州", upper, "本科", months, List.of("Java")));
                assertEquals((months <= 6 ? 10 : 0) + (upper >= 10000 ? 5 : 0) + 85, result.total());
            }
        }
    }

    @Test void exactSkillsAndAliasesKeepMissingEvidenceSeparate() {
        var result = MatchEngine.evaluate(Resume.sample(),
                job("北京", 8000, "硕士", 8, List.of("JavaScript", "Vue.js", "SpringBoot", "C++")));
        assertEquals(30, result.total());
        assertEquals(List.of("Vue.js", "SpringBoot"), result.covered());
        assertEquals(List.of("JavaScript", "C++"), result.missing());
    }

    @Test void emptyPreferencesAndNoRequirementsDoNotDivideByZero() {
        var student = new Resume(1, "校招", "数据分析", "", 0, "大专", 0, List.of(), "会用 Java");
        assertEquals(100, MatchEngine.evaluate(student, job("广州", 9000, "不限", 0, List.of())).total());
        assertEquals(40, MatchEngine.evaluate(student, job("广州", 9000, "大专", 0, List.of("Java"))).total());
    }
}
