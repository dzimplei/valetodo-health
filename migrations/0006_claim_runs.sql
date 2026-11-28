CREATE TABLE claim_runs (
  visit_id TEXT PRIMARY KEY REFERENCES visits(id) ON DELETE CASCADE,
  run_id TEXT NOT NULL,
  insurer TEXT NOT NULL,
  state TEXT NOT NULL CHECK(state IN ('running','submitting','submitted','sign_in','review','unknown','unavailable')),
  updated_at TEXT NOT NULL
);
