package com.jobfit.account;

import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.springframework.security.web.csrf.DefaultCsrfToken;

import static org.junit.jupiter.api.Assertions.assertEquals;

class GuidedDemoTest {
    @ParameterizedTest
    @CsvSource({
            "true,  jdbc:h2:mem:jobfit_tour;MODE=MySQL, true",
            "false, jdbc:h2:mem:jobfit, false",
            "true,  jdbc:h2:file:./.jobfit/demo, false",
            "true,  jdbc:mysql://localhost/jobfit, false"
    })
    void onlyExplicitMemoryToursAdvertiseDisposableStorage(boolean requested, String jdbcUrl, boolean active) {
        var controller = new AuthController(null, requested, jdbcUrl);
        var csrf = new DefaultCsrfToken("X-CSRF-TOKEN", "_csrf", "test");
        assertEquals(active, controller.session(null, csrf).guidedDemo());
    }
}
