-- No monthly conversion is assumed for a daily stipend or an undisclosed offer.
ALTER TABLE job_posting MODIFY COLUMN salary_min INT NULL;
ALTER TABLE job_posting MODIFY COLUMN salary_max INT NULL;
ALTER TABLE job_posting MODIFY COLUMN experience_months INT NULL;
ALTER TABLE job_posting ADD COLUMN salary_unit VARCHAR(16) NOT NULL DEFAULT 'MONTH';
ALTER TABLE job_posting ADD COLUMN source_url VARCHAR(450) NULL;
ALTER TABLE job_posting ADD COLUMN source_name VARCHAR(30) NULL;
ALTER TABLE job_posting ADD COLUMN checked_on DATE NULL;
ALTER TABLE job_posting ADD COLUMN deadline DATE NULL;
CREATE UNIQUE INDEX uq_posting_source ON job_posting(source_url);
ALTER TABLE job_posting ADD CONSTRAINT chk_salary_unit CHECK (
  (salary_unit IN ('MONTH', 'DAY') AND salary_min IS NOT NULL AND salary_max IS NOT NULL)
  OR (salary_unit IN ('NEGOTIABLE', 'UNKNOWN') AND salary_min IS NULL AND salary_max IS NULL)
);
