-- Existing accounts start at version zero. Updating a password revokes earlier logins.
ALTER TABLE account ADD COLUMN password_version BIGINT NOT NULL DEFAULT 0;
