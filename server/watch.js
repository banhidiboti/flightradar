/** The once-a-minute check: which planes entered whose zone. */
import { fetchStatesInBox } from "../js/adsbClient.js";
import { DEFAULT_PROXY_URL, HUNGARY_BBOX } from "../js/config.js";
import { haversineDistanceKm, projectPosition } from "../js/geo.js";
import { clearLookupCache, describePlane } from "../js/flightLookup.js";
import { knownAirlineName } from "../js/airlines.js";
import { sendPush } from "./webpush.js";

const CHECK_INTERVAL_SEC = 60;
const SWEEP_STEP_SEC = 5;
// A plane skirting the edge of the zone, or briefly lost by the feed,
// doesn't count as a new visit until it has been gone this long.
const FORGET_AFTER_MS = 10 * 60 * 1000;
// More new planes than this at once become a single summary.
const MAX_SEPARATE_ALERTS = 3;
// The free plan allows 50 outgoing requests per run; keep some headroom.
const REQUEST_BUDGET = 44;
const REQUESTS_PER_LOOKUP = 2;

/**
 * Was the plane in the zone at any moment since the previous check? A
 * fast plane crosses a small zone in well under a minute, so its path is
 * traced backwards instead of looking at the current position only.
 */
export function passedThroughZone(plane, zone) {
  const speed = plane.velocityMs || 0;
  const climb = plane.verticalRateMs || 0;
  for (let ago = 0; ago <= CHECK_INTERVAL_SEC; ago += SWEEP_STEP_SEC) {
    const [lat, lon] = projectPosition(plane.latitude, plane.longitude, plane.headingDeg, -speed * ago);
    if (
      plane.altitudeM - climb * ago <= zone.altitude_m &&
      haversineDistanceKm(zone.lat, zone.lon, lat, lon) <= zone.radius_km
    )
      return true;
    if (speed === 0) break;
  }
  return false;
}

/** Splits planes into newly entered ones and the updated "already announced" map. */
export function findEntered(planes, subscription, now) {
  const inside = {};
  for (const [icao24, seen] of Object.entries(JSON.parse(subscription.inside))) {
    if (now - seen < FORGET_AFTER_MS) inside[icao24] = seen;
  }
  const entered = [];
  for (const plane of planes) {
    if (!passedThroughZone(plane, subscription)) continue;
    if (!(plane.icao24 in inside)) entered.push(plane);
    inside[plane.icao24] = now;
  }
  return { entered, inside };
}

function summarize(planes) {
  const names = [...new Set(planes.map((plane) => knownAirlineName(plane.callsign) || plane.callsign))];
  const shown = names.slice(0, 4).join(", ");
  return {
    title: `${planes.length} gép a zónádban`,
    body: names.length > 4 ? `${shown} és mások` : shown,
    icao24: null,
  };
}

export async function runCheck(db, vapid) {
  const { results: subscriptions } = await db.prepare("SELECT * FROM subscriptions").all();
  if (subscriptions.length === 0) return;

  clearLookupCache();
  const states = await fetchStatesInBox(DEFAULT_PROXY_URL, HUNGARY_BBOX);
  const planes = states.filter((plane) => plane.altitudeM != null && !plane.onGround);
  const now = Date.now();
  let budget = REQUEST_BUDGET;
  const updates = [];

  for (const subscription of subscriptions) {
    const { entered, inside } = findEntered(planes, subscription, now);

    let alerts;
    if (entered.length > MAX_SEPARATE_ALERTS) alerts = [{ planes: entered }];
    else alerts = entered.map((plane) => ({ planes: [plane] }));

    let gone = false;
    for (const alert of alerts) {
      const single = alert.planes.length === 1 ? alert.planes[0] : null;
      const cost = 1 + (single ? REQUESTS_PER_LOOKUP : 0);
      let delivered = false;
      if (!gone && budget >= cost) {
        budget -= cost;
        const message = single ? { ...(await describePlane(single)), icao24: single.icao24 } : summarize(alert.planes);
        try {
          const response = await sendPush(subscription, { ...message, time: now }, vapid);
          delivered = response.ok;
          gone = response.status === 404 || response.status === 410;
          if (!response.ok) console.warn("push refused", response.status, (await response.text()).slice(0, 200));
        } catch (err) {
          console.warn("push failed", err.message);
        }
      }
      // Not announced yet: treat as new again next minute.
      if (!delivered) for (const plane of alert.planes) delete inside[plane.icao24];
    }

    const next = JSON.stringify(inside);
    if (gone) {
      updates.push(db.prepare("DELETE FROM subscriptions WHERE endpoint = ?").bind(subscription.endpoint));
    } else if (next !== subscription.inside) {
      updates.push(db.prepare("UPDATE subscriptions SET inside = ? WHERE endpoint = ?").bind(next, subscription.endpoint));
    }
  }
  if (updates.length > 0) await db.batch(updates);
}
