CREATE TABLE candidate_resume (
    id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    account_id BIGINT NOT NULL,
    title VARCHAR(60) NOT NULL,
    target_role VARCHAR(50) NOT NULL,
    city VARCHAR(24) NOT NULL,
    expected_salary INT NOT NULL,
    education VARCHAR(12) NOT NULL,
    experience_months INT NOT NULL,
    skills VARCHAR(1000) NOT NULL,
    project_text VARCHAR(3000) NOT NULL,
    CONSTRAINT fk_resume_account FOREIGN KEY (account_id) REFERENCES account(id) ON DELETE CASCADE,
    CONSTRAINT chk_resume_salary CHECK (expected_salary BETWEEN 0 AND 200000),
    CONSTRAINT chk_resume_experience CHECK (experience_months BETWEEN 0 AND 600)
);

CREATE TABLE job_posting (
    id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    title VARCHAR(80) NOT NULL,
    company VARCHAR(60) NOT NULL,
    industry VARCHAR(40) NOT NULL,
    category VARCHAR(32) NOT NULL,
    city VARCHAR(24) NOT NULL,
    job_type VARCHAR(8) NOT NULL,
    salary_min INT NOT NULL,
    salary_max INT NOT NULL,
    education VARCHAR(12) NOT NULL,
    experience_months INT NOT NULL,
    skills VARCHAR(1000) NOT NULL,
    description VARCHAR(3000) NOT NULL,
    is_sample BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT chk_salary_range CHECK (salary_max >= salary_min AND salary_min > 0 AND salary_max <= 200000),
    CONSTRAINT chk_minimum_experience CHECK (experience_months BETWEEN 0 AND 600)
);

CREATE INDEX idx_job_city_category ON job_posting (city, category);
CREATE INDEX idx_job_salary ON job_posting (salary_max);

CREATE TABLE favorite (
    account_id BIGINT NOT NULL,
    job_id BIGINT NOT NULL,
    PRIMARY KEY (account_id, job_id),
    CONSTRAINT fk_fav_account FOREIGN KEY (account_id) REFERENCES account(id) ON DELETE CASCADE,
    CONSTRAINT fk_fav_job FOREIGN KEY (job_id) REFERENCES job_posting(id) ON DELETE CASCADE
);
