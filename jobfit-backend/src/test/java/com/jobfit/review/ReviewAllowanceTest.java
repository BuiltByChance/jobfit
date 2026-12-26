package com.jobfit.review;

import com.jobfit.ApiTest;
import java.time.Instant;
import java.util.ArrayList;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.core.io.ClassPathResource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.jdbc.datasource.init.ResourceDatabasePopulator;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.server.ResponseStatusException;

import static org.junit.jupiter.api.Assertions.*;

class ReviewAllowanceTest extends ApiTest {
    private static final Instant NOON = Instant.parse("2026-12-26T04:00:00Z");
    @Autowired ReviewAllowance allowance;
    @Autowired JdbcTemplate db;

    @Test void perAccountAndSiteBalancesResetAtShanghaiMidnight() {
        var limits = new ReviewAllowance.Limits(2, 3);
        assertEquals(2, allowance.remaining(17, limits, NOON));
        assertEquals(1, allowance.reserve(17, limits, NOON));
        assertEquals(0, allowance.reserve(17, limits, NOON.plusSeconds(4)));
        assertEquals(1, allowance.remaining(18, limits, NOON));
        assertEquals(0, allowance.reserve(18, limits, NOON.plusSeconds(8)));
        assertEquals(0, allowance.remaining(19, limits, Instant.parse("2026-12-26T15:59:59Z")));
        Instant midnight = Instant.parse("2026-12-26T16:00:00Z");
        assertEquals(2, allowance.remaining(17, limits, midnight));
        assertEquals(1, allowance.reserve(17, limits, midnight));
        assertEquals(1, allowance.remaining(17, limits, midnight));
        assertEquals(2, allowance.remaining(18, limits, midnight));
        assertEquals(3, db.queryForObject("SELECT COUNT(*) FROM review_allowance", Integer.class));
        var limited = assertThrows(ResponseStatusException.class,
                () -> allowance.reserve(17, limits, midnight.plusSeconds(1)));
        assertEquals(429, limited.getStatusCode().value());
    }

    @Test void cannotOverdrawOrCreateUnboundedLimits() {
        assertThrows(IllegalArgumentException.class, () -> new ReviewAllowance.Limits(8, 2));
        assertThrows(IllegalArgumentException.class, () -> new ReviewAllowance.Limits(0, 2));
        assertThrows(IllegalArgumentException.class, () -> new ReviewAllowance.Limits(1, 100000));
        var limits = new ReviewAllowance.Limits(1, 1);
        assertEquals(0, allowance.reserve(41, limits, NOON));
        var error = assertThrows(ResponseStatusException.class, () -> allowance.reserve(42, limits, NOON));
        assertEquals(429, error.getStatusCode().value());
        assertEquals(0, allowance.remaining(41, limits, NOON));
    }

    @Test void isolatedConcurrentWritersAcrossReplicasShareOneLimit() throws Exception {
        var source = new DriverManagerDataSource("jdbc:h2:mem:" + username() + ";MODE=MySQL;LOCK_TIMEOUT=5000");
        try (var connection = source.getConnection(); var executor = Executors.newFixedThreadPool(6)) {
            new ResourceDatabasePopulator(new ClassPathResource("db/migration/V8__review_allowance.sql"))
                    .populate(connection);
            var clock = new CountDownLatch(1);
            var futures = new ArrayList<Future<Integer>>();
            var limits = new ReviewAllowance.Limits(1, 4);
            for (int i = 0; i < 15; i++) {
                long id = i + 1;
                futures.add(executor.submit(() -> {
                    clock.await();
                    var tx = new TransactionTemplate(new DataSourceTransactionManager(source));
                    var instance = new ReviewAllowance(new JdbcTemplate(source));
                    try {
                        tx.execute(status -> instance.reserve(id, limits, NOON));
                        return 1;
                    } catch (ResponseStatusException e) {
                        assertEquals(429, e.getStatusCode().value());
                        return 0;
                    }
                }));
            }
            clock.countDown();
            int allowed = 0;
            for (var future : futures) allowed += future.get();
            assertEquals(4, allowed);
            var newInstance = new ReviewAllowance(new JdbcTemplate(source));
            assertEquals(0, newInstance.remaining(88, limits, NOON));
        }
    }
}
