/** Title of the seeded practice event. Display text only: code identifies it by `events.is_practice`. */
export const LIVE_FLOOR_TITLE = 'BidWave Live Floor';

export const SCHEMA = /* sql */ `
CREATE TABLE IF NOT EXISTS users (
  id            INTEGER PRIMARY KEY,
  username      TEXT    NOT NULL UNIQUE COLLATE NOCASE,
  display_name  TEXT    NOT NULL,
  password_hash TEXT    NOT NULL,
  role          TEXT    NOT NULL CHECK (role IN ('ADMIN','SELLER','BIDDER')),
  trust_score   INTEGER NOT NULL DEFAULT 100,
  is_demo       INTEGER NOT NULL DEFAULT 0,   -- 0 real, 1 seeded demo account, 2 automated demo bot
  created_at    INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS events (
  id          INTEGER PRIMARY KEY,
  owner_id    INTEGER NOT NULL REFERENCES users(id),
  title       TEXT    NOT NULL,
  cause       TEXT    NOT NULL,
  description TEXT    NOT NULL DEFAULT '',
  goal_cents  INTEGER NOT NULL CHECK (goal_cents > 0),
  accent      TEXT    NOT NULL DEFAULT 'flare',
  is_practice INTEGER NOT NULL DEFAULT 0,      -- 1 for the single bot-driven practice floor
  created_at  INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS lots (
  id                  INTEGER PRIMARY KEY,
  event_id            INTEGER NOT NULL REFERENCES events(id),
  seller_id           INTEGER NOT NULL REFERENCES users(id),
  title               TEXT    NOT NULL,
  description         TEXT    NOT NULL,
  category            TEXT    NOT NULL,
  art_seed            INTEGER NOT NULL,
  strategy            TEXT    NOT NULL CHECK (strategy IN ('ENGLISH','DUTCH','SEALED')),
  starting_cents      INTEGER NOT NULL CHECK (starting_cents > 0),
  min_increment_cents INTEGER NOT NULL CHECK (min_increment_cents > 0),
  current_cents       INTEGER NOT NULL,
  current_bidder_id   INTEGER REFERENCES users(id),
  floor_cents         INTEGER NOT NULL DEFAULT 0,
  drop_cents          INTEGER NOT NULL DEFAULT 0,
  drop_interval_ms    INTEGER NOT NULL DEFAULT 0,
  starts_at           INTEGER NOT NULL,
  ends_at             INTEGER NOT NULL,
  original_ends_at    INTEGER NOT NULL,
  extensions          INTEGER NOT NULL DEFAULT 0,
  bid_count           INTEGER NOT NULL DEFAULT 0,
  status              TEXT    NOT NULL CHECK (status IN ('SCHEDULED','ACTIVE','CLOSED')),
  winner_id           INTEGER REFERENCES users(id),
  final_cents         INTEGER,
  is_showcase         INTEGER NOT NULL DEFAULT 0,
  withdrawn           INTEGER NOT NULL DEFAULT 0,
  version             INTEGER NOT NULL DEFAULT 0,  -- optimistic-locking column
  created_at          INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_lots_status_ends ON lots(status, ends_at);
CREATE INDEX IF NOT EXISTS idx_lots_event ON lots(event_id);
CREATE INDEX IF NOT EXISTS idx_lots_seller ON lots(seller_id);

CREATE TABLE IF NOT EXISTS bids (
  id           INTEGER PRIMARY KEY,
  lot_id       INTEGER NOT NULL REFERENCES lots(id),
  bidder_id    INTEGER NOT NULL REFERENCES users(id),
  amount_cents INTEGER NOT NULL,
  placed_at    INTEGER NOT NULL,
  accepted     INTEGER NOT NULL,
  reason       TEXT
);
CREATE INDEX IF NOT EXISTS idx_bids_lot ON bids(lot_id, accepted, amount_cents);
CREATE INDEX IF NOT EXISTS idx_bids_bidder ON bids(bidder_id, accepted);
CREATE INDEX IF NOT EXISTS idx_bids_time ON bids(placed_at);

CREATE TABLE IF NOT EXISTS watchlist (
  user_id    INTEGER NOT NULL REFERENCES users(id),
  lot_id     INTEGER NOT NULL REFERENCES lots(id),
  created_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, lot_id)
);

CREATE TABLE IF NOT EXISTS audit_log (
  id      INTEGER PRIMARY KEY,
  user_id INTEGER REFERENCES users(id),
  action  TEXT    NOT NULL,
  detail  TEXT    NOT NULL,
  ts      INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_audit_ts ON audit_log(ts);

CREATE TABLE IF NOT EXISTS fraud_flags (
  id          INTEGER PRIMARY KEY,
  user_id     INTEGER NOT NULL REFERENCES users(id),
  lot_id      INTEGER REFERENCES lots(id),
  kind        TEXT    NOT NULL CHECK (kind IN ('VELOCITY','SELF_BID','SHILL_SELLER','SHILL_PAIR')),
  detail      TEXT    NOT NULL,
  ts          INTEGER NOT NULL,
  resolved    INTEGER NOT NULL DEFAULT 0,
  resolved_by INTEGER REFERENCES users(id)
);
CREATE INDEX IF NOT EXISTS idx_flags_open ON fraud_flags(resolved, ts);
`;
