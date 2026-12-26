-- Only explicitly saved compact records live in the account database. A change
-- to the read-only board must never delete a user's saved job or application.
CREATE TABLE board_favorite (
    account_id BIGINT NOT NULL,
    job_id BIGINT NOT NULL,
    snapshot TEXT NOT NULL,
    PRIMARY KEY (account_id, job_id),
    CONSTRAINT fk_board_fav_owner FOREIGN KEY (account_id) REFERENCES account(id) ON DELETE CASCADE,
    CONSTRAINT chk_board_job_id CHECK (job_id BETWEEN 4503599627370496 AND 9007199254740991)
);
