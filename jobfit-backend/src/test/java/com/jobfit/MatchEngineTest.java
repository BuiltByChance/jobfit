package com.jobfit;

import com.jobfit.jobs.Job;
import com.jobfit.jobs.MatchEngine;
import com.jobfit.profile.Resume;
import java.util.List;
import java.util.stream.IntStream;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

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

    @ParameterizedTest(name = "{0} upper={1}, required months={2} → {6}%")
    @CsvSource({
        // Unit, upper, months, salary points, experience points, available points, total percent
        "MONTH,      10000, 6, 5, 10, 100, 70",
        "MONTH,       9999, 6, 0, 10, 100, 65",
        "MONTH,      10001, 7, 5,  0, 100, 60",
        "MONTH,      10000,  , 5,   ,  90, 67",
        "MONTH,       9999,  , 0,   ,  90, 61",
        "DAY,          300, 6,  , 10,  95, 68",
        "DAY,          300, 7,  ,  0,  95, 58",
        "DAY,          300,  ,  ,   ,  85, 65",
        "NEGOTIABLE,      , 0,  , 10,  95, 68",
        "UNKNOWN,         ,  ,  ,   ,  85, 65"
    })
    void missingFieldsAndNonMonthlyPayAdjustTheDenominator(
            String unit, Integer upper, Integer months, Integer salaryPoints,
            Integer experiencePoints, int available, int total) {
        Integer lower = upper == null ? null : ("MONTH".equals(unit) ? 6000 : 150);
        var opening = new Job(1, "开发实习生", "用例", "软件", "后端", "深圳、广州", "实习",
                lower, upper, "本科", months, List.of("Go / Java", "TypeScript"), "", true,
                unit, null, null, null, null);
        var result = MatchEngine.evaluate(Resume.sample(), opening);
        assertAll(
                () -> assertEquals(30, result.skills()),
                () -> assertEquals(15, result.education()),
                () -> assertEquals(10, result.city()),
                () -> assertEquals(salaryPoints, result.salary()),
                () -> assertEquals(experiencePoints, result.experience()),
                () -> assertEquals(available, result.available()),
                () -> assertEquals(total, result.total()));
    }

    @Test void skillGroupsAreCountedOnceAndCityNamesMustMatchAWholeEntry() {
        var person = new Resume(7, "练习", "Java", "广州", 0, "本科", 6,
                List.of("Go", "Java", "K8s", "TCP/IP"), "计划学习 Redis");
        var groups = List.of("Golang / Java", "Kubernetes", "TCP/IP", "Redis");
        var result = MatchEngine.evaluate(person, job("广州市、深圳", 7000, "本科", 0, groups));
        assertEquals(0, result.city());
        assertEquals(45, result.skills());
        assertEquals(groups.subList(0, 3), result.covered());
        assertEquals(List.of("Redis"), result.missing());
        assertEquals(10, MatchEngine.evaluate(person, job("深圳、广州", 7000, "本科", 0, groups)).city());
    }

    @Test void addingOneMoreRelevantTagNeverLowersTheScore() {
        for (int size = 1; size <= 30; size++) {
            var criteria = IntStream.range(0, size).mapToObj(i -> "tool" + i).toList();
            var opening = job("广州", 10000, "本科", 6, criteria);
            int previous = -1;
            for (int count = 0; count <= size; count++) {
                var person = new Resume(1, "测试", "开发", "广州", 10000, "本科", 6,
                        criteria.subList(0, count), "无");
                var result = MatchEngine.evaluate(person, opening);
                String detail = count + " of " + size;
                assertEquals(criteria.subList(0, count), result.covered(), detail);
                assertEquals(criteria.subList(count, size), result.missing(), detail);
                assertTrue(result.total() > previous && result.total() <= 100, detail);
                // Integer distance from the exact fraction, with half-points rounded up.
                int difference = 2 * (result.skills() * size - 60 * count);
                assertTrue(-size < difference && difference <= size, detail);
                previous = result.total();
            }
            assertEquals(100, previous);
        }
    }
}
