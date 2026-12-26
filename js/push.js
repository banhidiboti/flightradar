/**
 * Alerts while the app is closed: registers this device and its zone with
 * the Worker in /server, which watches the planes and sends Web Push.
 * Where there's no such backend, everything here reports "inactive" and
 * the app falls back to alerting only while it is open.
 */
const API = location.hostname.endsWith("github.io") ? "https://flightradar.banhidiboti.workers.dev/api/push" : "/api/push";

let active = false;
let pending = false;
let syncTimer = null;

export function isPushActive() {
  return active;
}

/** Registering; the browser's first contact with its push service can take half a minute. */
export function isPushPending() {
  return pending;
}

async function call(method, path, body) {
  const response = await fetch(`${API}/${path}`, {
    method,
    headers: body ? { "Content-Type": "application/json" } : {},
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(10000),
  });
  if (!response.ok) throw new Error(`push API ${response.status}`);
  return response;
}

function toBytes(base64url) {
  return Uint8Array.from(atob(base64url.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
}

function isSameKey(subscription, key) {
  const current = new Uint8Array(subscription.options.applicationServerKey || []);
  return current.length === key.length && current.every((byte, i) => byte === key[i]);
}

async function getSubscription() {
  if (!("serviceWorker" in navigator) || !("PushManager" in window)) return null;
  const registration = await navigator.serviceWorker.getRegistration();
  return registration ? registration.pushManager.getSubscription() : null;
}

const toZone = (config) => ({
  lat: config.zoneLat,
  lon: config.zoneLon,
  radiusKm: config.radiusKm,
  altitudeLimitM: config.altitudeLimitM,
});

/** Registers (or refreshes) this device. Needs notification permission. Returns whether push now works. */
export async function enablePush(config) {
  active = false;
  pending = true;
  try {
    if (!("serviceWorker" in navigator) || !("PushManager" in window)) return false;
    const { publicKey } = await (await call("GET", "key")).json();
    const key = toBytes(publicKey);
    const registration = await navigator.serviceWorker.ready;
    let subscription = await registration.pushManager.getSubscription();
    if (subscription && !isSameKey(subscription, key)) {
      await subscription.unsubscribe();
      subscription = null;
    }
    subscription ||= await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
    await call("PUT", "subscription", { subscription: subscription.toJSON(), zone: toZone(config) });
    active = true;
  } catch (err) {
    console.warn("Push unavailable:", err);
  } finally {
    pending = false;
  }
  return active;
}

/** Sends a changed zone to the server, once the user stops dragging the slider. */
export function syncPushZone(config, onFailure) {
  if (!active) return;
  clearTimeout(syncTimer);
  syncTimer = setTimeout(async () => {
    if (active && !(await enablePush(config))) onFailure();
  }, 800);
}

/** Removes this device and its zone from the server. */
export async function disablePush() {
  active = false;
  clearTimeout(syncTimer);
  try {
    const subscription = await getSubscription();
    if (!subscription) return;
    const { endpoint } = subscription;
    // Unsubscribing first: from here on nothing arrives, even if the server
    // can't be reached (it drops the dead entry at its next attempt).
    await subscription.unsubscribe();
    await call("DELETE", "subscription", { endpoint });
  } catch (err) {
    console.warn("Push removal incomplete:", err);
  }
}

export async function sendTestPush() {
  const subscription = await getSubscription();
  if (!subscription) throw new Error("no subscription");
  await call("POST", "test", { endpoint: subscription.endpoint });
}

/** Alerts the service worker received while the app was closed, for the alert log. */
export async function takeReceivedAlerts() {
  if (!("caches" in window)) return [];
  const cache = await caches.open("flightwatch-alerts");
  const alerts = [];
  for (const request of await cache.keys()) {
    const response = await cache.match(request);
    if (response) alerts.push(await response.json());
    await cache.delete(request);
  }
  return alerts.sort((a, b) => a.time - b.time);
}
