package com.jobfit.review;

import java.time.Instant;
import java.time.ZoneId;
import java.util.List;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

/** Reserve before dispatch. A timeout might still cost money. Database locks end before the HTTP call. */
@Service
class ReviewAllowance {
    private static final ZoneId ZONE = ZoneId.of("Asia/Shanghai");
    private final JdbcTemplate db;

    ReviewAllowance(JdbcTemplate db) {
        this.db = db;
    }

    record Limits(int perAccount, int site) {
        Limits {
            if (perAccount < 1 || perAccount > 200 || site < perAccount || site > 2000) {
                throw new IllegalArgumentException("请核对每日模型调用次数上限");
            }
        }
    }

    private record Bucket(long id, int attempts, long last) {}

    int remaining(long id, Limits limits, Instant now) {
        if (id <= 0) throw new IllegalArgumentException("无效账号");
        var rows = db.query("""
                SELECT bucket, day_key, attempts, last_request_ms FROM review_allowance
                WHERE bucket IN (0, ?) AND day_key = ?
                """, (rs, row) -> new Bucket(rs.getLong(1), rs.getInt(3), rs.getLong(4)),
                id, day(now));
        return available(limits, rows);
    }

    @Transactional
    public int reserve(long id, Limits limits, Instant now) {
        if (id <= 0) throw new IllegalArgumentException("无效账号");
        long day = day(now);
        // Acquire locks in the same order on every replica. Both MySQL and H2 use MySQL syntax.
        var site = lock(0L, day);
        var account = lock(id, day);
        if (now.toEpochMilli() - account.last() < 3000) {
            throw new ResponseStatusException(HttpStatus.TOO_MANY_REQUESTS, "操作较快，请稍后再试");
        }
        int available = available(limits, List.of(site, account));
        if (available <= 0) {
            throw new ResponseStatusException(HttpStatus.TOO_MANY_REQUESTS, "今日 AI 分析额度已用完，本地对照仍可用");
        }
        int count = db.update("""
                UPDATE review_allowance SET attempts = CASE WHEN day_key = ? THEN attempts + 1 ELSE 1 END,
                  day_key = ?, last_request_ms = ? WHERE bucket IN (0, ?)
                """, day, day, now.toEpochMilli(), id);
        if (count != 2) throw new IllegalStateException("未能保留调用额度");
        return available - 1;
    }

    private static long day(Instant now) {
        return now.atZone(ZONE).toLocalDate().toEpochDay();
    }

    private Bucket lock(long id, long today) {
        db.update("""
                INSERT INTO review_allowance (bucket, day_key, attempts, last_request_ms)
                VALUES (?, ?, 0, 0) ON DUPLICATE KEY UPDATE bucket = bucket
                """, id, today);
        return db.queryForObject("""
                SELECT bucket, day_key, attempts, last_request_ms FROM review_allowance WHERE bucket = ? FOR UPDATE
                """, (rs, row) -> {
            long day = rs.getLong(2);
            if (day > today) throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "额度暂不可用");
            return new Bucket(rs.getLong(1), day == today ? rs.getInt(3) : 0, rs.getLong(4));
        }, id);
    }

    private int available(Limits limits, List<Bucket> rows) {
        int balance = limits.perAccount();
        for (var row : rows) {
            int limit = row.id() == 0 ? limits.site() : limits.perAccount();
            balance = Math.min(balance, limit - row.attempts());
        }
        return Math.max(balance, 0);
    }
}
