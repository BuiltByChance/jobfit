package com.jobfit.jobs;

import com.jobfit.profile.Qualifications;
import com.jobfit.profile.Resume;
import java.util.List;
import java.util.Arrays;
import java.util.stream.Collectors;

public final class MatchEngine {
    private MatchEngine() {}

    public record Breakdown(int total, int available, int skills, int education, Integer experience, int city, Integer salary,
                            List<String> covered, List<String> missing) {}

    /** Only explicit tags contribute skill evidence. Prose alone never asserts a skill. */
    public static Breakdown evaluate(Resume resume, Job job) {
        var known = resume.skills().stream().map(Qualifications::key).collect(Collectors.toSet());
        var tags = job.skills().stream().collect(Collectors.partitioningBy(
                skill -> Arrays.stream(skill.split(" / ")).map(Qualifications::key).anyMatch(known::contains)));
        List<String> covered = tags.get(true);
        int skills = job.skills().isEmpty() ? 60 : (int) Math.round(60.0 * covered.size() / job.skills().size());
        int education = Qualifications.DEGREES.indexOf(resume.education())
                >= Qualifications.DEGREES.indexOf(job.education()) ? 15 : 0;
        int city = resume.city().isBlank() || List.of(job.city().split("、")).contains(resume.city()) ? 10 : 0;
        // Null means incomparable, not a failed requirement. Never infer days worked per month.
        Integer experience = job.experienceMonths() == null ? null :
                (resume.experienceMonths() >= job.experienceMonths() ? 10 : 0);
        Integer salary = !"MONTH".equals(job.salaryUnit()) || job.salaryMax() == null ? null :
                (resume.expectedSalary() <= job.salaryMax() ? 5 : 0);
        int available = 100 - (experience == null ? 10 : 0) - (salary == null ? 5 : 0);
        int earned = skills + education + city + (experience == null ? 0 : experience) + (salary == null ? 0 : salary);
        return new Breakdown((int) Math.round(100.0 * earned / available), available, skills, education,
                experience, city, salary, covered, tags.get(false));
    }
}
