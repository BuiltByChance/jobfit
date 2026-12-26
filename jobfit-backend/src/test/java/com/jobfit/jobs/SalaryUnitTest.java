package com.jobfit.jobs;

import java.util.Locale;
import org.junit.jupiter.api.Test;
import org.springframework.web.server.ResponseStatusException;

import static org.junit.jupiter.api.Assertions.assertEquals;

/** Digits stand for lower bound, upper bound and salary sort, in that order. */
class SalaryUnitTest {
    @Test void u000() { check(null, null, "newest", "UNKNOWN", "UNKNOWN"); }
    @Test void u001() { check(null, null, "salary", null, "MONTH"); }
    @Test void u010() { check(null, 12000, "match", "DAY", "DAY"); }
    @Test void u011() { check(null, 12000, "salary", "NEGOTIABLE", "400"); }
    @Test void u100() { check(8000, null, "newest", null, "MONTH"); }
    @Test void u101() { check(8000, null, "salary", "MONTH", "MONTH"); }
    @Test void u110() { check(8000, 12000, "match", "UNKNOWN", "400"); }
    @Test void u111() { check(8000, 12000, "salary", "DAY", "DAY"); }

    private void check(Integer min, Integer max, String sort, String unit, String expected) {
        var filter = new JobSearch(null, null, null, null, null, unit, min, max,
                null, null, sort, null, null, null);
        String actual;
        try {
            actual = filter.effectiveUnit();
        } catch (ResponseStatusException e) {
            actual = Integer.toString(e.getStatusCode().value());
        }
        if (Boolean.getBoolean("jobfit.test.trace")) {
            System.out.printf(Locale.ROOT, "JOBFIT_UNIT|%s|%s|%s|%s|%s|%s%n",
                    min, max, sort, unit, expected, actual);
        }
        assertEquals(expected, actual);
    }
}
