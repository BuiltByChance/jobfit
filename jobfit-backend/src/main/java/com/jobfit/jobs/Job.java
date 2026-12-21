package com.jobfit.jobs;

import java.util.List;

public record Job(long id, String title, String company, String industry, String category,
                  String city, String jobType, int salaryMin, int salaryMax, String education,
                  int experienceMonths, List<String> skills, String description, boolean sample) {}
