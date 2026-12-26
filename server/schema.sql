-- One row per device that asked for alerts while the app is closed.
-- `inside` is a JSON map (icao24 -> last seen, ms) of planes already announced.
CREATE TABLE IF NOT EXISTS subscriptions (
  endpoint TEXT PRIMARY KEY,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  lat REAL NOT NULL,
  lon REAL NOT NULL,
  radius_km REAL NOT NULL,
  altitude_m REAL NOT NULL,
  inside TEXT NOT NULL DEFAULT '{}',
  updated_at INTEGER NOT NULL
);
