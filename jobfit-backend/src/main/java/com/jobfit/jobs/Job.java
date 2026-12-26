package com.jobfit.jobs;

import java.util.List;
import java.time.LocalDate;

public record Job(long id, String title, String company, String industry, String category,
                  String city, String jobType, Integer salaryMin, Integer salaryMax, String education,
                  Integer experienceMonths, List<String> skills, String description, boolean sample,
                  String salaryUnit, String sourceName, String sourceUrl, LocalDate checkedOn, LocalDate deadline) {
    @com.fasterxml.jackson.annotation.JsonProperty("board")
    public boolean board() { return JobBoard.isBoard(id); }
}
