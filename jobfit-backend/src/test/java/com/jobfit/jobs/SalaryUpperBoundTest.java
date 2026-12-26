package com.jobfit.jobs;

import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;

import static org.junit.jupiter.api.Assertions.*;

class SalaryUpperBoundTest {
    private JobSearch search(String unit, Integer maximum) {
        // Neither a lower bound nor salary ordering should trigger the unit check.
        return new JobSearch(null, null, null, null, null, unit, null, maximum,
                null, null, "match", null, null, null);
    }

    @ParameterizedTest
    @ValueSource(ints = {0, 200})
    void upperBoundAloneDefaultsToMonthly(int maximum) {
        assertNull(search(null, null).effectiveUnit());
        assertEquals("MONTH", search(null, maximum).effectiveUnit());
    }

    @ParameterizedTest
    @ValueSource(strings = {"NEGOTIABLE", "UNKNOWN"})
    void upperBoundAloneRejectsUnpricedUnits(String unit) {
        assertEquals(unit, search(unit, null).effectiveUnit());
        var error = assertThrows(ResponseStatusException.class,
                () -> search(unit, 200).effectiveUnit());
        assertEquals(HttpStatus.BAD_REQUEST, error.getStatusCode());
        assertEquals("薪资区间和排序需要明确日薪或月薪", error.getReason());
    }
}
