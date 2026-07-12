-- PostgreSQL session storage required by connect-pg-simple.
CREATE TABLE IF NOT EXISTS "portal_sessions" (
  "sid" varchar NOT NULL PRIMARY KEY,
  "sess" json NOT NULL,
  "expire" timestamp(6) NOT NULL
);

CREATE INDEX IF NOT EXISTS "portal_sessions_expire_idx" ON "portal_sessions" ("expire");
