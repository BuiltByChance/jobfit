-- Keep a small snapshot so removing a job or a favorite does not erase personal notes.
CREATE TABLE job_application (
    id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    account_id BIGINT NOT NULL,
    reference_key VARCHAR(80) NOT NULL,
    posting_id BIGINT NULL,
    source_type VARCHAR(12) NOT NULL,
    title VARCHAR(240) NOT NULL,
    company VARCHAR(120) NOT NULL,
    city VARCHAR(240) NOT NULL,
    job_type VARCHAR(8) NOT NULL,
    source_url VARCHAR(1024) NULL,
    deadline DATE NULL,
    stage VARCHAR(16) NOT NULL,
    applied_on DATE NULL,
    follow_up DATE NULL,
    resume_title VARCHAR(60) NOT NULL,
    note VARCHAR(1000) NOT NULL,
    revision INT NOT NULL DEFAULT 1,
    updated_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    CONSTRAINT fk_application_owner FOREIGN KEY (account_id) REFERENCES account(id) ON DELETE CASCADE,
    CONSTRAINT uq_application_owner_reference UNIQUE (account_id, reference_key),
    CONSTRAINT chk_application_stage CHECK (stage IN ('PLANNED','APPLIED','TEST','INTERVIEW','OFFER','CLOSED')),
    CONSTRAINT chk_application_dates CHECK (
        (stage <> 'PLANNED' OR applied_on IS NULL)
        AND (stage <> 'CLOSED' OR follow_up IS NULL)
        AND (follow_up IS NULL OR applied_on IS NULL OR follow_up >= applied_on)
    )
);
CREATE INDEX idx_applications_owner_updated ON job_application(account_id, updated_at, id);
