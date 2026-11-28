CREATE TABLE agent_activity (
  id TEXT PRIMARY KEY,
  visit_id TEXT REFERENCES visits(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK(kind IN ('insurer_submitted','revenue_receipt_added','demo_insurer_submitted','demo_revenue_filed')),
  provider TEXT NOT NULL,
  amount INTEGER NOT NULL CHECK(amount >= 0),
  reference TEXT,
  recorded_at TEXT NOT NULL,
  image_type TEXT CHECK(image_type IN ('image/png','image/jpeg')),
  image_data BLOB,
  CHECK((image_type IS NULL) = (image_data IS NULL)),
  CHECK((visit_id IS NULL) = (kind IN ('demo_insurer_submitted','demo_revenue_filed')))
);
CREATE INDEX agent_activity_recent ON agent_activity(recorded_at DESC,id DESC);
CREATE INDEX agent_activity_visit ON agent_activity(visit_id,kind);
