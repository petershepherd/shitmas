-- Red Candle Run (Cloudflare D1 / SQLite). Safe to run again after an update: it only adds what is missing.

-- all-time board
CREATE TABLE IF NOT EXISTS scores (
  id    TEXT PRIMARY KEY,          -- random player id kept in the player's browser
  name  TEXT NOT NULL,
  score INTEGER NOT NULL,
  dist  INTEGER NOT NULL,
  at    INTEGER NOT NULL,          -- unix ms of the best run
  flumes INTEGER NOT NULL DEFAULT 0 -- most Yule Log Flumes cleared in one run
);
CREATE INDEX IF NOT EXISTS scores_by_score ON scores (score DESC, at ASC);

-- weekly ("week:2026-W48") and daily-chart ("day:2026-11-28") boards
CREATE TABLE IF NOT EXISTS boards (
  board TEXT NOT NULL,
  id    TEXT NOT NULL,
  name  TEXT NOT NULL,
  score INTEGER NOT NULL,
  dist  INTEGER NOT NULL,
  at    INTEGER NOT NULL,
  flumes INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (board, id)
);
CREATE INDEX IF NOT EXISTS boards_by_score ON boards (board, score DESC, at ASC);

-- daily chart snapshots ("chart:2026-11-28") and the live price ("price")
CREATE TABLE IF NOT EXISTS cache (
  k  TEXT PRIMARY KEY,
  v  TEXT NOT NULL,
  at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS throttle (
  ip TEXT PRIMARY KEY,             -- SHA-256 of the caller's IP, never the IP itself
  at INTEGER NOT NULL
);

-- wallets linked to players (holder tiers). One row per player; the wallet proved itself with a signed message.
CREATE TABLE IF NOT EXISTS holders (
  id     TEXT PRIMARY KEY,         -- the player id
  wallet TEXT NOT NULL,            -- Solana address (public)
  amount REAL NOT NULL DEFAULT 0,  -- whole tokens held when last checked
  tier   INTEGER NOT NULL DEFAULT 0,
  at     INTEGER NOT NULL          -- unix ms of the last balance check
);
CREATE INDEX IF NOT EXISTS holders_by_wallet ON holders (wallet, at);
