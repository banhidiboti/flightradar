import { fetchFlightRoute, fetchAirlineName } from "./flightLookup.js";
import { aircraftName } from "./aircraftTypes.js";

const ENABLED_KEY = "flightwatch.notifEnabled";

// The app's own on/off switch, separate from the browser permission: a page
// can't revoke a granted permission, so switching off has to be tracked here.
let enabled = readStoredEnabled();

export function isNotificationSupported() {
  return "Notification" in window;
}

function readStoredEnabled() {
  try {
    return localStorage.getItem(ENABLED_KEY) !== "false";
  } catch {
    return true;
  }
}

export function areNotificationsEnabled() {
  return isNotificationSupported() && Notification.permission === "granted" && enabled;
}

export function setNotificationsEnabled(value) {
  enabled = value;
  try {
    localStorage.setItem(ENABLED_KEY, String(value));
  } catch {
    // ignore storage failures, the choice still applies for this session
  }
}

export async function requestNotificationPermission() {
  if (!isNotificationSupported()) {
    throw new Error("Ez a böngésző nem támogatja a Notification API-t.");
  }
  return Notification.requestPermission();
}

export function registerNotificationServiceWorker() {
  if (!("serviceWorker" in navigator)) return;
  navigator.serviceWorker.register("sw.js").catch(() => {
    // Notifications just fall back to the direct Notification constructor
    // below (fine on desktop, silently unavailable on mobile Chrome - no
    // worse off than before this existed).
  });
}

/** "Arnavutköy, Istanbul" -> "Istanbul (IST)", "Bordeaux/Mérignac" -> "Bordeaux (BOD)" */
function formatPlace(airport) {
  const city = airport.city ? airport.city.split(",").pop().split("/")[0].trim() : airport.name;
  const code = airport.iata || airport.icao;
  return city ? `${city}${code ? ` (${code})` : ""}` : code || "ismeretlen";
}

/** Airline and aircraft in the title, origin -> destination in the body. */
export async function notifyPlaneEntered(plane) {
  if (!areNotificationsEnabled()) return;

  const route = await fetchFlightRoute(plane.callsign);
  const airline = (route && route.airlineName) || (await fetchAirlineName(plane.callsign));

  const title = [airline || plane.callsign, aircraftName(plane.aircraftType)].filter(Boolean).join(" · ");
  const options = {
    body: route ? `${formatPlace(route.origin)} → ${formatPlace(route.destination)}` : "Útvonal ismeretlen",
    tag: plane.icao24,
    data: { callsign: plane.callsign },
  };

  // Android Chrome (and most other mobile browsers) refuse `new
  // Notification(...)` outright - it only works through a service worker
  // registration there. Desktop supports both; routing through the SW
  // when available keeps the behavior consistent everywhere, with the
  // plain constructor as a fallback for browsers with Notification
  // support but no service worker.
  if ("serviceWorker" in navigator) {
    try {
      // `ready` can hang forever if registration never actually
      // activates (e.g. sw.js failed to load) - race it against a
      // timeout so a broken SW can't block notifications entirely.
      const registration = await Promise.race([
        navigator.serviceWorker.ready,
        new Promise((_, reject) => setTimeout(() => reject(new Error("service worker not ready")), 3000)),
      ]);
      await registration.showNotification(title, options);
      return;
    } catch {
      // fall through to the direct constructor below
    }
  }

  const notification = new Notification(title, options);
  notification.onclick = () => {
    window.open(`https://www.flightradar24.com/${plane.callsign.trim()}`, "_blank");
  };
}
