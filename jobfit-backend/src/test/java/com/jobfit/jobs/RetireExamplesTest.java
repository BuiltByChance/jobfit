package com.jobfit.jobs;

import java.sql.DriverManager;
import java.sql.Statement;
import java.util.Map;
import java.util.UUID;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertEquals;

class RetireExamplesTest {
    @Test void upgradesAnExistingDatabaseWithoutDroppingRealEntriesOrPrivateNotes() throws Exception {
        String url = "jdbc:h2:mem:" + UUID.randomUUID() + ";MODE=MySQL;DATABASE_TO_LOWER=TRUE";
        try (var connection = DriverManager.getConnection(url, "sa", "");
             var sql = connection.createStatement()) {
            Flyway.configure().dataSource(url, "sa", "").target("6").load().migrate();
            assertEquals(24, count(sql, "job_posting WHERE is_sample=TRUE"));
            sql.execute("INSERT INTO account(username,password_hash,display_name) VALUES('qa','x','QA')");
            sql.execute("""
                    INSERT INTO job_posting(title,company,industry,category,city,job_type,salary_min,salary_max,
                        education, experience_months, skills, description, is_sample, source_url)
                    SELECT title,company,industry,category,city,job_type,salary_min,salary_max,education,
                        experience_months,skills,description,FALSE,'https://jobs.example.org/live' FROM job_posting WHERE id=1
                    """);
            sql.execute("INSERT INTO favorite(account_id,job_id) SELECT 1,id FROM job_posting WHERE id=1 OR is_sample=FALSE");
            sql.execute("""
                    INSERT INTO job_application(account_id,reference_key,posting_id,source_type,title,company,city,
                        job_type,stage,resume_title,note)
                    VALUES(1,'job:1',1,'SAMPLE','A','B','C','实习','PLANNED','草稿','我的记录')
                    """);
            var live = Flyway.configure().dataSource(url,"sa","").placeholders(Map.of("fixtures","false")).load();
            live.migrate();
            live.migrate();
            assertEquals(0, count(sql, "job_posting WHERE is_sample=TRUE"));
            assertEquals(1, count(sql, "job_posting WHERE source_url IS NOT NULL"));
            assertEquals(1, count(sql, "favorite WHERE account_id=1"));
            assertEquals(1, count(sql, "retired_sample_favorite WHERE account_id=1 AND job_id=1"));
            assertEquals(1, count(sql, "job_application WHERE note='我的记录'"));
        }
    }

    private int count(Statement sql, String table) throws Exception {
        try (var rs = sql.executeQuery("SELECT COUNT(*) FROM " + table)) {
            rs.next();
            return rs.getInt(1);
        }
    }
}
