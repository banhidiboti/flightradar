/** Persisted history of planes that entered the zone, newest first. */
const LOG_KEY = "flightwatch.alertLog";
const SEEN_KEY = "flightwatch.alertLogSeenAt";
const MAX_ENTRIES = 50;
// Reloading the page makes every plane still inside "enter" again; don't
// list the same visit twice.
const SAME_VISIT_MS = 10 * 60 * 1000;

function read(key, fallback) {
  try {
    return JSON.parse(localStorage.getItem(key)) ?? fallback;
  } catch {
    return fallback;
  }
}

function write(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // storage unavailable - the log then only lives for this session
  }
}

const stored = read(LOG_KEY, []);
let entries = Array.isArray(stored) ? stored : [];
let seenAt = Number(read(SEEN_KEY, 0)) || 0;

export function getAlertLog() {
  return entries;
}

export function addAlert({ icao24, title, body, time = Date.now() }) {
  if (icao24 && entries.some((e) => e.icao24 === icao24 && Math.abs(time - e.time) < SAME_VISIT_MS)) return;
  entries = [{ icao24, title, body, time }, ...entries].sort((a, b) => b.time - a.time).slice(0, MAX_ENTRIES);
  write(LOG_KEY, entries);
}

export function clearAlertLog() {
  entries = [];
  write(LOG_KEY, entries);
}

export function unseenAlertCount() {
  return entries.filter((e) => e.time > seenAt).length;
}

export function markAlertsSeen() {
  seenAt = Date.now();
  write(SEEN_KEY, seenAt);
}
