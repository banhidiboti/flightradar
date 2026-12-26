/**
 * On-demand lookups for a single aircraft - all free, keyless and with
 * CORS enabled for any origin (no proxy needed). Used only when a plane is
 * selected or enters the zone, never on every poll cycle, to keep request
 * volume minimal.
 *
 * A lot of aircraft have no matching route or photo (private/general
 * aviation, charter, military, data gaps), so any failure or 404 resolves
 * to `null` instead of throwing.
 */
import { airlinePrefix, knownAirlineName } from "./airlines.js";
import { aircraftName } from "./aircraftTypes.js";

const BASE_URL = "https://api.adsbdb.com/v0";
const PHOTO_URL = "https://api.planespotters.net/pub/photos/hex";

/** url -> Promise<json>. Failed lookups are dropped again so they can be retried. */
const cache = new Map();

/** For the server, which must not reuse lookups started by an earlier run. */
export function clearLookupCache() {
  cache.clear();
}

function cachedJson(url) {
  if (!cache.has(url)) {
    cache.set(
      url,
      safeFetchJson(url).then((data) => {
        if (data === null) cache.delete(url);
        return data;
      }),
    );
  }
  return cache.get(url);
}

async function safeFetchJson(url, timeoutMs = 8000) {
  const controller = new AbortController();
  const timeoutHandle = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, { signal: controller.signal });
    if (!response.ok) return null;
    return await response.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timeoutHandle);
  }
}

export async function fetchFlightRoute(callsign) {
  const trimmed = (callsign || "").trim();
  if (!trimmed) return null;

  const data = await cachedJson(`${BASE_URL}/callsign/${encodeURIComponent(trimmed)}`);
  const route = data && data.response && data.response.flightroute;
  if (!route || !route.origin || !route.destination) return null;

  const toAirport = (a) => ({
    icao: a.icao_code || null,
    iata: a.iata_code || null,
    name: a.name || null,
    city: a.municipality || null,
    lat: a.latitude,
    lon: a.longitude,
  });

  return {
    airlineName: route.airline ? route.airline.name : null,
    origin: toAirport(route.origin),
    destination: toAirport(route.destination),
  };
}

/** Airline from the callsign's ICAO prefix, for flights with no known route. */
export async function fetchAirlineName(callsign) {
  const known = knownAirlineName(callsign);
  if (known) return known;
  const prefix = airlinePrefix(callsign);
  if (!prefix) return null;

  const data = await cachedJson(`${BASE_URL}/airline/${prefix}`);
  const airline = data && Array.isArray(data.response) ? data.response[0] : null;
  return (airline && airline.name) || null;
}

/** Photo of this exact airframe. Planespotters requires showing the credit and linking back. */
export async function fetchPlanePhoto(icao24) {
  if (!/^[0-9a-f]{6}$/i.test(icao24)) return null;
  const data = await cachedJson(`${PHOTO_URL}/${icao24}`);
  const photo = data && Array.isArray(data.photos) ? data.photos[0] : null;
  const image = photo && (photo.thumbnail_large || photo.thumbnail);
  if (!image || !/^https:\/\//.test(image.src) || !/^https:\/\//.test(photo.link)) return null;
  return { src: image.src, link: photo.link, photographer: photo.photographer || "ismeretlen" };
}

/** "Arnavutköy, Istanbul" -> "Istanbul", "Bordeaux/Mérignac" -> "Bordeaux" */
export function cityName(airport) {
  const city = airport.city ? airport.city.split(",").pop().split("/")[0].trim() : airport.name;
  return city || airport.icao || "ismeretlen";
}

function formatPlace(airport) {
  const code = airport.iata || airport.icao;
  const city = cityName(airport);
  return code && code !== city ? `${city} (${code})` : city;
}

/** Alert text: airline and aircraft as title, origin -> destination as body. */
export async function describePlane(plane) {
  const route = await fetchFlightRoute(plane.callsign);
  const airline = (route && route.airlineName) || (await fetchAirlineName(plane.callsign));
  return {
    title: [airline || plane.callsign, aircraftName(plane.aircraftType)].filter(Boolean).join(" · "),
    body: route ? `${formatPlace(route.origin)} → ${formatPlace(route.destination)}` : "Útvonal ismeretlen",
  };
}
