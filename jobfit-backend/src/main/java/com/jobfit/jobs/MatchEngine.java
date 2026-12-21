package com.jobfit.jobs;

import com.jobfit.profile.Qualifications;
import com.jobfit.profile.Resume;
import java.util.List;
import java.util.stream.Collectors;

public final class MatchEngine {
    private MatchEngine() {}

    public record Breakdown(int total, int skills, int education, int experience, int city, int salary,
                            List<String> covered, List<String> missing) {}

    /** Only explicit tags contribute skill evidence. Prose alone never asserts a skill. */
    public static Breakdown evaluate(Resume resume, Job job) {
        var known = resume.skills().stream().map(Qualifications::key).collect(Collectors.toSet());
        var tags = job.skills().stream().collect(Collectors.partitioningBy(
                skill -> known.contains(Qualifications.key(skill))));
        List<String> covered = tags.get(true);
        int skills = job.skills().isEmpty() ? 60 : (int) Math.round(60.0 * covered.size() / job.skills().size());
        int education = Qualifications.DEGREES.indexOf(resume.education())
                >= Qualifications.DEGREES.indexOf(job.education()) ? 15 : 0;
        int experience = resume.experienceMonths() >= job.experienceMonths() ? 10 : 0;
        int city = resume.city().isBlank() || resume.city().equals(job.city()) ? 10 : 0;
        int salary = resume.expectedSalary() <= job.salaryMax() ? 5 : 0;
        return new Breakdown(skills + education + experience + city + salary,
                skills, education, experience, city, salary, covered, tags.get(false));
    }
}
