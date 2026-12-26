-- One counter per permitted account, plus bucket 0 for the whole site.
-- Store only the current day's usage, never advice, evidence, job IDs or credentials.
CREATE TABLE review_allowance (
    bucket BIGINT NOT NULL PRIMARY KEY,
    day_key BIGINT NOT NULL,
    attempts INTEGER NOT NULL,
    last_request_ms BIGINT NOT NULL,
    CONSTRAINT chk_allowance_bucket CHECK (bucket >= 0),
    CONSTRAINT chk_allowance_attempts CHECK (attempts >= 0)
);
