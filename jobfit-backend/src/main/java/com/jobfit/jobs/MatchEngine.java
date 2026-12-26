package com.jobfit.jobs;

import com.jobfit.profile.Qualifications;
import com.jobfit.profile.Resume;
import java.util.List;
import java.util.Arrays;
import java.util.ArrayList;
import java.util.Set;
import java.util.stream.Collectors;

public final class MatchEngine {
    private MatchEngine() {}

    public record Breakdown(Integer total, int available, Integer skills, Integer education, Integer experience,
                            Integer city, Integer salary, List<String> covered, List<String> missing) {
        int order() { return total == null ? -1 : total; }
    }

    /** Compute once per resume and request. Labels on the board already come from the shared dictionary. */
    static final class BoardScorer {
        private final Resume resume;
        private final Set<String> known;
        private final int degree;

        BoardScorer(Resume resume) {
            this.resume = resume;
            var keys = resume.skills().stream().map(Qualifications::key).collect(Collectors.toSet());
            known = JobBoard.TERMS.stream().filter(s -> keys.contains(Qualifications.key(s))).collect(Collectors.toSet());
            degree = Qualifications.DEGREES.indexOf(resume.education());
        }

        private int degreePoints(Job job) {
            return degree >= Qualifications.DEGREES.indexOf(job.education()) ? 15 : 0;
        }

        private int cityPoints(Job job) {
            return resume.city().isBlank() || job.city().equals(resume.city())
                    || (job.city().contains("、") && List.of(job.city().split("、")).contains(resume.city())) ? 10 : 0;
        }

        private Integer total(Job job, int covered) {
            if (job.skills().isEmpty()) return null;
            int earned = skillPoints(job, covered) + (job.education().isEmpty() ? 0 : degreePoints(job))
                    + (job.city().isEmpty() ? 0 : cityPoints(job));
            return (int) Math.round(100.0 * earned / available(job));
        }

        private int skillPoints(Job job, int count) {
            return (int) Math.round(60.0 * count / job.skills().size());
        }

        private int available(Job job) {
            return (job.skills().isEmpty() ? 0 : 60) + (job.education().isEmpty() ? 0 : 15)
                    + (job.city().isEmpty() ? 0 : 10);
        }

        int order(Job job) {
            if (job.skills().isEmpty()) return -1;
            int covered = 0;
            for (String skill : job.skills()) if (known.contains(skill)) covered++;
            // Tie-break only equal percentages. Prefer more observed dimensions and
            // more matched tags over a perfect score inferred from one tag.
            return total(job, covered) * 100000 + available(job) * 1000 + covered;
        }

        Breakdown score(Job job) {
            var covered = new ArrayList<String>();
            var missing = new ArrayList<String>();
            for (String skill : job.skills()) (known.contains(skill) ? covered : missing).add(skill);
            return new Breakdown(total(job, covered.size()), available(job),
                    job.skills().isEmpty() ? null : skillPoints(job, covered.size()),
                    job.education().isEmpty() ? null : degreePoints(job), null,
                    job.city().isEmpty() ? null : cityPoints(job), null, covered, missing);
        }
    }

    /** Only explicit tags contribute skill evidence. Prose alone never asserts a skill. */
    public static Breakdown evaluate(Resume resume, Job job) {
        if (JobBoard.isBoard(job.id())) return new BoardScorer(resume).score(job);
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
