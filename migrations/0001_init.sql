-- Kerala Venues schema (Cloudflare D1 / SQLite)
CREATE TABLE IF NOT EXISTS venues (
  id INTEGER PRIMARY KEY,
  osm_id TEXT UNIQUE,
  name TEXT NOT NULL,
  name_ml TEXT,
  type TEXT NOT NULL,
  lat REAL NOT NULL,
  lng REAL NOT NULL,
  address TEXT,
  district TEXT,
  phone TEXT,
  website TEXT,
  opening_hours TEXT,
  serves_alcohol TEXT DEFAULT 'UNKNOWN',
  amenities TEXT DEFAULT '[]',
  google_place_id TEXT,
  g_rating REAL,
  g_count INTEGER,
  g_hours TEXT,
  g_fetched_at TEXT,
  source TEXT,
  verified INTEGER DEFAULT 0,
  updated_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS venues_geo ON venues(lat, lng);
CREATE INDEX IF NOT EXISTS venues_type ON venues(type);

CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY,
  name TEXT UNIQUE NOT NULL,
  muted_until INTEGER DEFAULT 0,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS reviews (
  id INTEGER PRIMARY KEY,
  venue_id INTEGER NOT NULL REFERENCES venues(id),
  user_id INTEGER NOT NULL REFERENCES users(id),
  stars INTEGER NOT NULL CHECK (stars BETWEEN 1 AND 5),
  body TEXT,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (venue_id, user_id)
);

-- Check-ins store the time only, never the user's coordinates.
CREATE TABLE IF NOT EXISTS check_ins (
  id INTEGER PRIMARY KEY,
  venue_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  ts INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS ci_idx ON check_ins(user_id, venue_id, ts);

CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY,
  venue_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  body TEXT NOT NULL,
  hidden INTEGER DEFAULT 0,
  ts INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS msg_idx ON messages(venue_id, ts);

CREATE TABLE IF NOT EXISTS reports (
  id INTEGER PRIMARY KEY,
  message_id INTEGER NOT NULL,
  reporter_id INTEGER NOT NULL,
  ts INTEGER NOT NULL,
  UNIQUE (message_id, reporter_id)
);
