-- 002_rate_limits: Postgres-backed counters (replaces Redis; single store until OTP needs it).
CREATE TABLE IF NOT EXISTS rate_limits (
  key TEXT PRIMARY KEY,
  count INT NOT NULL DEFAULT 1,
  expires_at TIMESTAMPTZ NOT NULL,
  CONSTRAINT rate_limits_count_positive CHECK (count > 0)
);
CREATE INDEX IF NOT EXISTS rate_limits_expires_idx ON rate_limits (expires_at);
