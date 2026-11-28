CREATE TABLE tax_relief_received (
  year INTEGER PRIMARY KEY,
  amount INTEGER NOT NULL CHECK (amount >= 0),
  recorded_at INTEGER NOT NULL
);

CREATE TABLE fee_checkouts (
  id TEXT PRIMARY KEY,
  amount INTEGER NOT NULL CHECK (amount >= 50),
  state TEXT NOT NULL CHECK (state IN ('creating', 'open', 'paid', 'expired')),
  live INTEGER NOT NULL CHECK (live IN (0, 1)),
  expires_at INTEGER NOT NULL,
  stripe_session TEXT UNIQUE,
  paid_at INTEGER
);

CREATE UNIQUE INDEX fee_checkout_active ON fee_checkouts (live)
WHERE state IN ('creating', 'open');
