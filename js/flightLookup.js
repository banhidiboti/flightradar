/**
 * On-demand, click-triggered route lookup against adsbdb.com - a free,
 * keyless flight-route database with CORS enabled for any origin (no
 * proxy needed). Used only when a plane is selected or enters the zone,
 * never on every poll cycle, to keep request volume minimal. Aircraft
 * type doesn't need a separate lookup here - adsb.lol already includes
 * it in the live state (see adsbClient.js, the `aircraftType` field).
 *
 * A lot of state vectors have no matching route (private/general
 * aviation, charter, military, data gaps), so any failure or 404
 * resolves to `null` instead of throwing.
 */

const BASE_URL = "https://api.adsbdb.com/v0";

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

  const data = await safeFetchJson(`${BASE_URL}/callsign/${encodeURIComponent(trimmed)}`);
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

/** Airline from the callsign's ICAO prefix ("WMT8603" -> WMT), for flights with no known route. */
export async function fetchAirlineName(callsign) {
  const match = /^([A-Z]{3})\d/.exec((callsign || "").trim());
  if (!match) return null;

  const data = await safeFetchJson(`${BASE_URL}/airline/${match[1]}`);
  const airline = data && Array.isArray(data.response) ? data.response[0] : null;
  return (airline && airline.name) || null;
}
