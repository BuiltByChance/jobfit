-- Preserve V3's checksum for existing installations. Only isolated fixtures
-- and the dedicated training session keep the sample catalog.
CREATE TABLE retired_sample_favorite (
    account_id BIGINT NOT NULL,
    job_id BIGINT NOT NULL,
    PRIMARY KEY (account_id, job_id),
    CONSTRAINT fk_old_sample_owner FOREIGN KEY (account_id) REFERENCES account(id) ON DELETE CASCADE
);

-- favorite has a cascading foreign key. Save old bookmark references, without
-- duplicating job descriptions. Application snapshots and notes are independent.
INSERT INTO retired_sample_favorite (account_id, job_id)
SELECT f.account_id, f.job_id FROM favorite f
JOIN job_posting j ON f.job_id = j.id
WHERE j.is_sample = TRUE AND '${fixtures}' <> 'true';

DELETE FROM job_posting WHERE is_sample = TRUE AND '${fixtures}' <> 'true';
