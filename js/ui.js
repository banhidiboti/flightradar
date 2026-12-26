/** DOM rendering only - no state beyond what is on screen, no fetching. */
import { compassPoint, haversineDistanceKm } from "./geo.js";
import { knownAirlineName } from "./airlines.js";
import { aircraftName } from "./aircraftTypes.js";
import { cityName } from "./flightLookup.js";

const el = (id) => document.getElementById(id);
const VIEW_TITLES = { list: "Gépek", log: "Riasztások", settings: "Beállítások", plane: "" };

/** Thousands separated by a thin space: 11 582 */
const formatNumber = (n) => String(Math.round(n)).replace(/\B(?=(\d{3})+$)/g, "\u202f");
const formatKm = (km) => (km < 10 ? `${km.toFixed(1).replace(".", ",")} km` : `${formatNumber(km)} km`);

function node(tag, className, text) {
  const n = document.createElement(tag);
  if (className) n.className = className;
  if (text != null) n.textContent = text;
  return n;
}

// --- sheet and tabs ---------------------------------------------------------

/** Shows one view in the sheet, or closes it with `null`. */
export function showView(view) {
  el("sheet").hidden = view === null;
  for (const name of Object.keys(VIEW_TITLES)) el(`view-${name}`).hidden = name !== view;
  if (view !== null) {
    el("sheet-title").textContent = VIEW_TITLES[view];
    el("sheet").scrollTop = 0;
  }
  for (const tab of document.querySelectorAll("#tabs button")) {
    tab.setAttribute("aria-pressed", String(tab.dataset.view === view));
  }
}

/** Pixels of the map hidden behind the panels, so it can centre on what's actually visible. */
export function coveredArea() {
  const top = el("top-stack").getBoundingClientRect().bottom;
  const tabs = el("tabs").getBoundingClientRect();
  const sheet = el("sheet").getBoundingClientRect();
  const isPhone = tabs.width > window.innerWidth * 0.8;
  if (isPhone) return { top, left: 0, bottom: window.innerHeight - (el("sheet").hidden ? tabs.top : sheet.top) };
  return { top, left: el("sheet").hidden ? 0 : sheet.right, bottom: 0 };
}

let toastTimer = null;
export function showToast(message, ms = 4500) {
  const toast = el("toast");
  toast.textContent = message;
  toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toast.hidden = true;
  }, ms);
}

// --- status -----------------------------------------------------------------

export function setStatus(planeCount, zoneCount) {
  el("status-count").textContent = zoneCount > 0 ? `${planeCount} gép · ${zoneCount} a zónában` : `${planeCount} gép`;
}

export function setStatusUpdated(date) {
  el("status-updated").textContent = date.toLocaleTimeString("hu-HU");
}

/** @param {"connecting"|"live"|"paused"|"error"} state */
export function setConnectionState(state) {
  el("status-dot").className = state;
  if (state === "paused") el("status-updated").textContent = "szünetel";
}

export function setStatusError(message) {
  el("status-error").textContent = message || "";
  el("status-error").hidden = !message;
}

export function setMoveMode(on) {
  el("move-bar").hidden = !on;
  document.body.classList.toggle("moving-zone", on);
}

// --- plane list and alert log -------------------------------------------------

function planeRow(plane) {
  const row = node("li");
  const button = node("button", "row");
  button.type = "button";
  button.dataset.icao24 = plane.icao24;

  const main = node("span", "row-main");
  const name = node("span", "row-title");
  name.append(node("i", `dot ${plane.state}`), plane.callsign);
  const details = [knownAirlineName(plane.callsign), aircraftName(plane.aircraftType)].filter(Boolean).join(" · ");
  main.append(name, node("span", "row-sub", details || "ismeretlen típus"));

  const rate = plane.verticalRateMs || 0;
  const arrow = rate > 1 ? "▲ " : rate < -1 ? "▼ " : "";
  const side = node("span", "row-side");
  side.append(node("span", "", `${arrow}${formatNumber(plane.altitudeM)} m`), node("span", "row-sub", formatKm(plane.distanceKm)));

  button.append(main, side);
  row.append(button);
  return row;
}

export function renderPlaneList(planes, emptyMessage) {
  el("plane-list").replaceChildren(...planes.map(planeRow));
  el("plane-list-empty").hidden = planes.length > 0;
  el("plane-list-empty").textContent = emptyMessage;
}

export function setListFilter(filter) {
  for (const chip of document.querySelectorAll("#list-filters button")) {
    chip.setAttribute("aria-pressed", String(chip.dataset.filter === filter));
  }
}

function formatWhen(time) {
  const date = new Date(time);
  const clock = date.toLocaleTimeString("hu-HU", { hour: "2-digit", minute: "2-digit" });
  if (date.toDateString() === new Date().toDateString()) return clock;
  return `${date.toLocaleDateString("hu-HU", { month: "short", day: "numeric" })} ${clock}`;
}

export function renderAlertLog(entries) {
  el("log-list").replaceChildren(
    ...entries.map((entry) => {
      const row = node("li");
      const button = node("button", "row");
      button.type = "button";
      button.dataset.icao24 = entry.icao24 || "";
      const main = node("span", "row-main");
      main.append(node("span", "row-title", entry.title), node("span", "row-sub", entry.body));
      button.append(main, node("span", "row-side row-sub", formatWhen(entry.time)));
      row.append(button);
      return row;
    }),
  );
  el("log-empty").hidden = entries.length > 0;
  el("log-clear").hidden = entries.length === 0;
}

export function setLogBadge(count) {
  el("log-badge").hidden = count === 0;
  el("log-badge").textContent = count > 9 ? "9+" : String(count);
}

// --- plane details ------------------------------------------------------------

export function renderPlane(plane) {
  el("sheet-title").textContent = plane.callsign;
  el("sp-altitude").textContent = `${formatNumber(plane.altitudeM)} m`;
  el("sp-speed").textContent = plane.velocityMs != null ? `${formatNumber(plane.velocityMs * 3.6)} km/h` : "–";
  const rate = plane.verticalRateMs == null ? null : Math.round(plane.verticalRateMs);
  el("sp-vrate").textContent = rate == null ? "–" : rate === 0 ? "szinten" : `${rate > 0 ? "▲" : "▼"} ${Math.abs(rate)} m/s`;
  el("sp-heading").textContent = `${compassPoint(plane.headingDeg)} (${Math.round(plane.headingDeg)}°)`;
  el("sp-distance").textContent = formatKm(plane.distanceKm);
  el("sp-registration").textContent = plane.registration || "–";
  el("sp-fr24-link").href = `https://www.flightradar24.com/${encodeURIComponent(plane.callsign)}`;
}

export function renderPlaneSubtitle(plane, airline) {
  el("sp-subtitle").textContent =
    [airline || knownAirlineName(plane.callsign), aircraftName(plane.aircraftType)].filter(Boolean).join(" · ") ||
    "Ismeretlen típus";
}

function formatDuration(hours) {
  const minutes = Math.max(1, Math.round(hours * 60));
  return minutes < 60 ? `${minutes} perc` : `${Math.floor(minutes / 60)} ó ${minutes % 60} p`;
}

/** `route`: undefined while loading, null when unknown. */
export function renderRoute(route, plane) {
  el("sp-route").hidden = route === null;
  const note = el("sp-route-note");
  note.textContent = route === null ? "Ehhez a járathoz nem ismert az útvonal." : "";
  el("sp-progress").style.width = "0%";
  for (const side of ["origin", "destination"]) {
    const airport = route && route[side];
    el(`sp-${side}-code`).textContent = airport ? airport.iata || airport.icao || "?" : "…";
    el(`sp-${side}`).textContent = airport ? cityName(airport) : "";
    el(`sp-${side}`).title = (airport && airport.name) || "";
  }
  if (!route) return;

  const { origin, destination } = route;
  if (![origin.lat, origin.lon, destination.lat, destination.lon].every(Number.isFinite)) return;
  const flown = haversineDistanceKm(origin.lat, origin.lon, plane.latitude, plane.longitude);
  const left = haversineDistanceKm(plane.latitude, plane.longitude, destination.lat, destination.lon);
  const total = haversineDistanceKm(origin.lat, origin.lon, destination.lat, destination.lon);
  // The database maps callsigns to routes, and callsigns get reused. A plane
  // nowhere near the line between the two airports is flying something else.
  if (flown + left > total * 1.4 + 200) {
    note.textContent = "A gép messze jár ettől az útvonaltól, lehet, hogy az adat elavult.";
    return;
  }
  el("sp-progress").style.width = `${Math.round((flown / (flown + left)) * 100)}%`;
  const speedKmh = (plane.velocityMs || 0) * 3.6;
  note.textContent =
    `Még ${formatNumber(left)} km légvonalban` + (speedKmh > 150 ? `, kb. ${formatDuration(left / speedKmh)}` : "");
}

export function renderPhoto(photo) {
  el("sp-photo").hidden = !photo;
  if (!photo) {
    el("sp-photo-img").removeAttribute("src");
    return;
  }
  el("sp-photo-img").src = photo.src;
  el("sp-photo-link").href = photo.link;
  el("sp-photo-credit").textContent = `© ${photo.photographer} / Planespotters.net`;
}

export function setFollowing(on) {
  el("sp-follow").setAttribute("aria-pressed", String(on));
  el("sp-follow").textContent = on ? "Követés leállítása" : "Követés";
}

// --- settings -------------------------------------------------------------------

function setSlider(input, value) {
  // Values typed in by hand in older versions may lie outside the slider.
  input.max = Math.max(Number(input.max), value);
  input.min = Math.min(Number(input.min), value);
  input.value = value;
}

export function renderZoneLabels({ radiusKm, altitudeLimitM }) {
  el("radius-value").textContent = `${radiusKm} km`;
  el("altitude-value").textContent = `${formatNumber(altitudeLimitM)} m`;
}

export function fillSettings(config) {
  setSlider(el("radiusKm"), config.radiusKm);
  setSlider(el("altitudeLimitM"), config.altitudeLimitM);
  renderZoneLabels(config);
  el("awake-toggle").checked = config.keepAwake;
  el("refreshIntervalSec").value = config.refreshIntervalSec;
  el("proxyUrl").value = config.proxyUrl;
}

export function readZoneSliders() {
  return { radiusKm: el("radiusKm").valueAsNumber, altitudeLimitM: el("altitudeLimitM").valueAsNumber };
}

/** An empty number field reads as NaN (not 0), so validateConfig() rejects it. */
export function readAdvancedForm() {
  return { refreshIntervalSec: el("refreshIntervalSec").valueAsNumber, proxyUrl: el("proxyUrl").value.trim() };
}

export function showConfigErrors(errors) {
  el("config-errors").hidden = errors.length === 0;
  el("config-errors").replaceChildren(...errors.map((message) => node("li", "", message)));
}

export function setMonitoringButton(isRunning) {
  el("toggle-monitoring").textContent = isRunning ? "Figyelés szüneteltetése" : "Figyelés folytatása";
}

export function renderNotificationSettings({ enabled, supported, hint }) {
  el("notif-toggle").checked = enabled;
  el("notif-toggle").disabled = !supported;
  el("notif-test").hidden = !enabled;
  el("notif-hint").hidden = !hint;
  el("notif-hint").textContent = hint || "";
}
