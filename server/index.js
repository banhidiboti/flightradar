/**
 * Cloudflare Worker behind the app: serves the static files (see "assets"
 * in wrangler.jsonc) and sends alerts while the app is closed. Devices
 * register at /api/push/*, a cron trigger checks the planes every minute.
 *
 * Needs the secret VAPID_PRIVATE_KEY (npx wrangler secret put VAPID_PRIVATE_KEY).
 */
import { runCheck } from "./watch.js";
import { fromBase64Url, sendPush } from "./webpush.js";

// The app may also be opened from GitHub Pages, which has no backend.
const ALLOWED_ORIGINS = ["https://banhidiboti.github.io"];

// Only real push services: the Worker sends requests to whatever is stored
// here, so arbitrary URLs must not get in.
const PUSH_HOSTS = /(^|\.)(push\.apple\.com|fcm\.googleapis\.com|push\.services\.mozilla\.com|notify\.windows\.com)$/;

// Each device costs work every minute; keeps this personal app inside the free plan.
const MAX_SUBSCRIPTIONS = 20;

function vapidKeys(env) {
  return { publicKey: env.VAPID_PUBLIC_KEY, privateKey: env.VAPID_PRIVATE_KEY, subject: env.VAPID_SUBJECT };
}

function isPushEndpoint(endpoint) {
  try {
    const url = new URL(endpoint);
    return url.protocol === "https:" && PUSH_HOSTS.test(url.hostname) && endpoint.length < 1000;
  } catch {
    return false;
  }
}

function hasLength(base64url, bytes) {
  try {
    return typeof base64url === "string" && fromBase64Url(base64url).length === bytes;
  } catch {
    return false;
  }
}

const between = (value, min, max) => typeof value === "number" && value >= min && value <= max;

function isValidRegistration({ subscription, zone } = {}) {
  return Boolean(
    subscription &&
      zone &&
      isPushEndpoint(subscription.endpoint) &&
      subscription.keys &&
      hasLength(subscription.keys.p256dh, 65) &&
      hasLength(subscription.keys.auth, 16) &&
      between(zone.lat, -90, 90) &&
      between(zone.lon, -180, 180) &&
      between(zone.radiusKm, 0.1, 300) &&
      between(zone.altitudeLimitM, 1, 30000),
  );
}

async function handleApi(request, env, path) {
  if (path === "/api/push/key" && request.method === "GET") {
    // No secret yet means nothing could be sent; the app then says so.
    if (!env.VAPID_PRIVATE_KEY) return Response.json({ error: "push is not configured" }, { status: 503 });
    return Response.json({ publicKey: env.VAPID_PUBLIC_KEY });
  }

  const body = await request.json().catch(() => ({}));

  if (path === "/api/push/subscription" && request.method === "PUT") {
    if (!isValidRegistration(body)) return Response.json({ error: "invalid subscription" }, { status: 400 });
    const { subscription, zone } = body;
    const { count } = await env.DB.prepare("SELECT COUNT(*) AS count FROM subscriptions WHERE endpoint <> ?")
      .bind(subscription.endpoint)
      .first();
    if (count >= MAX_SUBSCRIPTIONS) return Response.json({ error: "full" }, { status: 507 });
    await env.DB.prepare(
      `INSERT INTO subscriptions (endpoint, p256dh, auth, lat, lon, radius_km, altitude_m, updated_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
       ON CONFLICT (endpoint) DO UPDATE SET p256dh = ?2, auth = ?3, lat = ?4, lon = ?5, radius_km = ?6, altitude_m = ?7, updated_at = ?8`,
    )
      .bind(
        subscription.endpoint,
        subscription.keys.p256dh,
        subscription.keys.auth,
        zone.lat,
        zone.lon,
        zone.radiusKm,
        zone.altitudeLimitM,
        Date.now(),
      )
      .run();
    return new Response(null, { status: 204 });
  }

  if (path === "/api/push/subscription" && request.method === "DELETE") {
    await env.DB.prepare("DELETE FROM subscriptions WHERE endpoint = ?").bind(String(body.endpoint)).run();
    return new Response(null, { status: 204 });
  }

  if (path === "/api/push/test" && request.method === "POST") {
    const row = await env.DB.prepare("SELECT * FROM subscriptions WHERE endpoint = ?").bind(String(body.endpoint)).first();
    if (!row) return Response.json({ error: "unknown subscription" }, { status: 404 });
    const message = { title: "Próbaértesítés", body: "Működik! Bezárt appnál is így szól majd.", icao24: null, test: true };
    const response = await sendPush(row, message, vapidKeys(env));
    return Response.json({ status: response.status }, { status: response.ok ? 200 : 502 });
  }

  return Response.json({ error: "not found" }, { status: 404 });
}

export default {
  async fetch(request, env) {
    const path = new URL(request.url).pathname;
    if (!path.startsWith("/api/")) return new Response("Not found", { status: 404 });

    const cors = {};
    const origin = request.headers.get("Origin");
    if (ALLOWED_ORIGINS.includes(origin)) {
      cors["Access-Control-Allow-Origin"] = origin;
      cors["Access-Control-Allow-Methods"] = "GET, PUT, POST, DELETE";
      cors["Access-Control-Allow-Headers"] = "Content-Type";
    }
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });

    const response = await handleApi(request, env, path);
    for (const [name, value] of Object.entries(cors)) response.headers.set(name, value);
    return response;
  },

  async scheduled(event, env) {
    if (env.VAPID_PRIVATE_KEY) await runCheck(env.DB, vapidKeys(env));
  },
};
