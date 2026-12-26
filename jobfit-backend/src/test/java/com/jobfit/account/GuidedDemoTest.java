package com.jobfit.account;

import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.springframework.security.web.csrf.DefaultCsrfToken;

import static org.junit.jupiter.api.Assertions.assertEquals;

class GuidedDemoTest {
    @ParameterizedTest
    @CsvSource({
            "true,  jdbc:h2:mem:jobfit_tour;MODE=MySQL, true, false",
            "false, jdbc:h2:mem:jobfit, false, false",
            "true,  jdbc:h2:file:./.jobfit/demo, false, true",
            "true,  jdbc:mysql://localhost/jobfit, false, true",
            "false, jdbc:mysql://db:3306/jobfit_stage, false, true",
            "false, jdbc:unknown, false, false"
    })
    void reportsStorageIndependentlyOfTheTour(boolean requested, String jdbcUrl,
                                               boolean active, boolean persistent) {
        var controller = new AuthController(null, requested, jdbcUrl);
        var csrf = new DefaultCsrfToken("X-CSRF-TOKEN", "_csrf", "test");
        assertEquals(active, controller.session(null, csrf).guidedDemo());
        assertEquals(persistent, controller.session(null, csrf).persistent());
    }
}
