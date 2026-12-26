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

/** `onOpenPlane(icao24)` runs when a plane's notification is tapped while the app is open. */
export function registerNotificationServiceWorker(onOpenPlane, onAlertReceived) {
  window.addEventListener("flightwatch:open-plane", (event) => onOpenPlane(event.detail));
  if (!("serviceWorker" in navigator)) return;
  navigator.serviceWorker.addEventListener("message", (event) => {
    if (event.data && event.data.type === "open-plane") onOpenPlane(event.data.icao24);
    if (event.data && event.data.type === "alert-received") onAlertReceived();
  });
  navigator.serviceWorker.register("sw.js").catch(() => {
    // Notifications just fall back to the direct Notification constructor
    // below (fine on desktop, silently unavailable on mobile Chrome - no
    // worse off than before this existed).
  });
}

/** `icao24` (optional) is the plane to open in the app when the notification is tapped. */
export async function showAppNotification({ title, body, icao24 = null }) {
  if (!areNotificationsEnabled()) return;

  const options = { body, icon: "icons/icon-192.png", tag: icao24 || "flightwatch", data: { icao24 } };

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
    window.focus();
    if (icao24) window.dispatchEvent(new CustomEvent("flightwatch:open-plane", { detail: icao24 }));
  };
}
