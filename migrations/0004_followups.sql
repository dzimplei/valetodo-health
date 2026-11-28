CREATE TABLE scheduled_appointments (
 source TEXT NOT NULL, external_id TEXT NOT NULL, provider TEXT NOT NULL, ends_at TEXT NOT NULL,
 state TEXT NOT NULL, PRIMARY KEY(source,external_id)
);
CREATE INDEX scheduled_due ON scheduled_appointments(state,ends_at);
CREATE TABLE notices (
 visit_id TEXT PRIMARY KEY REFERENCES visits(id) ON DELETE CASCADE,
 due_at INTEGER NOT NULL, attempts INTEGER NOT NULL DEFAULT 0, delivered_at INTEGER
);
CREATE TABLE push_devices (endpoint_hash TEXT PRIMARY KEY, protected TEXT NOT NULL);
