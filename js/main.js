import { loadConfig, saveConfig, validateConfig, HUNGARY_BBOX, MAP_INITIAL_VIEW } from "./config.js";
import { haversineDistanceKm } from "./geo.js";
import { fetchStatesInBox, AdsbError } from "./adsbClient.js";
import { ZoneTracker } from "./zoneTracker.js";
import {
  areNotificationsEnabled,
  setNotificationsEnabled,
  requestNotificationPermission,
  showAppNotification,
  isNotificationSupported,
  registerNotificationServiceWorker,
} from "./notifications.js";
import { createMapView } from "./mapView.js";
import { fetchFlightRoute, fetchAirlineName, fetchPlanePhoto, describePlane } from "./flightLookup.js";
import { knownAirlineName } from "./airlines.js";
import { aircraftName } from "./aircraftTypes.js";
import { BUDAPEST_AIRPORT, DOMESTIC_RADIUS_KM, DOMESTIC_ALTITUDE_M } from "./airports.js";
import { getAlertLog, addAlert, clearAlertLog, unseenAlertCount, markAlertsSeen } from "./alertLog.js";
import { isWakeLockSupported, setKeepAwake } from "./wakeLock.js";
import { enablePush, disablePush, isPushActive, isPushPending, syncPushZone, sendTestPush, takeReceivedAlerts } from "./push.js";
import * as ui from "./ui.js";

const el = (id) => document.getElementById(id);

const zoneTracker = new ZoneTracker();
let config = loadConfig();

/** Planes from the latest poll, with `distanceKm` and `state` for the current zone. */
let planes = [];
let hasData = false;

let isPolling = false;
/** Bumped on every stop, so a request still in flight from before can't restart its own poll loop. */
let pollSession = 0;
let pollTimer = null;

/** Open sheet view: "list" | "log" | "settings" | "plane" | null */
let view = null;
let listFilter = "all";
/** { icao24, route } - route is undefined while loading, null when unknown. */
let selected = null;
let isFollowing = false;
let isMovingZone = false;
/** Plane to open as soon as data arrives (app launched from a notification). */
let pendingPlane = new URLSearchParams(location.search).get("plane");

const mapView = createMapView({
  onPlaneClick: selectPlane,
  onMapClick: handleMapClick,
  onAirportClick: () => openList("domestic"),
  onUserPan: () => setFollowing(false),
});

function init() {
  registerNotificationServiceWorker(openPlaneFromNotification, collectReceivedAlerts);
  collectReceivedAlerts();
  // Also refreshes the server's copy, in case the browser renewed the subscription.
  if (areNotificationsEnabled()) enablePush(config).then(refreshNotificationSettings);

  mapView.init("map", MAP_INITIAL_VIEW);
  mapView.setZoneCircle(config.zoneLat, config.zoneLon, config.radiusKm);
  mapView.addAirportMarker(BUDAPEST_AIRPORT);

  ui.fillSettings(config);
  el("awake-row").hidden = !isWakeLockSupported();
  setKeepAwake(config.keepAwake);
  refreshNotificationSettings();
  ui.setLogBadge(unseenAlertCount());

  for (const tab of document.querySelectorAll("#tabs button")) {
    tab.addEventListener("click", () => openView(view === tab.dataset.view ? null : tab.dataset.view));
  }
  el("sheet-close").addEventListener("click", () => openView(null));
  el("status-bar").addEventListener("click", () => openList(planes.some((p) => p.state === "alert") ? "alert" : "all"));

  el("list-search").addEventListener("input", renderList);
  for (const chip of document.querySelectorAll("#list-filters button")) {
    chip.addEventListener("click", () => openList(chip.dataset.filter));
  }
  el("plane-list").addEventListener("click", onRowClick);
  el("log-list").addEventListener("click", onRowClick);
  el("log-clear").addEventListener("click", () => {
    clearAlertLog();
    ui.renderAlertLog(getAlertLog());
  });

  for (const id of ["radiusKm", "altitudeLimitM"]) {
    el(id).addEventListener("input", onZoneSliderInput);
    el(id).addEventListener("change", () => mapView.ensureZoneVisible(ui.coveredArea()));
  }
  el("move-zone").addEventListener("click", () => setMovingZone(true));
  el("move-cancel").addEventListener("click", () => setMovingZone(false));
  el("zone-here").addEventListener("click", async () => {
    const position = await locateUser();
    if (position) moveZone(position.lat, position.lon);
  });
  el("notif-toggle").addEventListener("change", onNotifToggle);
  el("notif-test").addEventListener("click", onTestNotification);
  el("awake-toggle").addEventListener("change", (event) => {
    updateConfig({ keepAwake: event.target.checked });
    setKeepAwake(config.keepAwake);
  });
  el("config-form").addEventListener("submit", onSaveAdvanced);
  el("toggle-monitoring").addEventListener("click", () => (isPolling ? stopMonitoring() : startMonitoring()));

  el("go-zone").addEventListener("click", () => {
    setFollowing(false);
    mapView.focusZone(ui.coveredArea());
  });
  el("go-location").addEventListener("click", async () => {
    setFollowing(false);
    const position = await locateUser();
    if (position) mapView.flyTo(position.lat, position.lon);
  });
  el("sp-follow").addEventListener("click", () => setFollowing(!isFollowing));
  // The photo makes the panel taller, which may cover the plane it belongs to.
  el("sp-photo-img").addEventListener("load", () => {
    if (selected) mapView.revealPlane(selected.icao24, ui.coveredArea());
  });
  el("sp-photo-img").addEventListener("error", () => ui.renderPhoto(null));

  // Phones freeze the page in the background; catch up right away on return
  // instead of showing minutes-old positions until the next cycle.
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState !== "visible") return;
    collectReceivedAlerts();
    if (isPolling) startMonitoring();
  });

  if (validateConfig(config).length === 0) startMonitoring();
  else ui.setConnectionState("paused");
}

function updateConfig(changes) {
  config = { ...config, ...changes };
  saveConfig(config);
}

// --- sheet ------------------------------------------------------------------

function openView(next) {
  if (next !== "plane") clearSelection();
  view = next;
  ui.showView(view);
  if (view === "list") renderList();
  if (view === "log") {
    ui.renderAlertLog(getAlertLog());
    markAlertsSeen();
    ui.setLogBadge(0);
  }
}

function openList(filter) {
  listFilter = filter;
  ui.setListFilter(filter);
  if (view !== "list") openView("list");
  else renderList();
}

function renderList() {
  const query = el("list-search").value.trim().toLowerCase();
  const matches = (plane) =>
    [plane.callsign, knownAirlineName(plane.callsign), aircraftName(plane.aircraftType), plane.aircraftType, plane.registration]
      .filter(Boolean)
      .some((text) => text.toLowerCase().includes(query));
  const rows = planes
    .filter((plane) => (listFilter === "all" || plane.state === listFilter) && (!query || matches(plane)))
    .sort((a, b) => a.distanceKm - b.distanceKm);

  let empty = "Nincs a keresésnek megfelelő gép.";
  if (!hasData) empty = "Adatok betöltése…";
  else if (!query && listFilter === "alert") empty = "Most nincs gép a zónádban a megadott magasság alatt.";
  else if (!query && listFilter === "domestic") empty = "Most nem látszik Budapesten fel- vagy leszálló gép.";
  ui.renderPlaneList(rows, empty);
}

function onRowClick(event) {
  const row = event.target.closest("[data-icao24]");
  if (!row || !row.dataset.icao24) return;
  if (planes.some((plane) => plane.icao24 === row.dataset.icao24)) selectPlane(row.dataset.icao24);
  else ui.showToast("Ez a gép már nincs a térképen.");
}

// --- selected plane -----------------------------------------------------------

function selectPlane(icao24) {
  const plane = planes.find((p) => p.icao24 === icao24);
  if (!plane || isMovingZone) return;

  setFollowing(false);
  mapView.clearRoute();
  selected = { icao24, route: undefined };
  openView("plane");
  mapView.selectPlane(icao24);
  ui.renderPhoto(null);
  ui.renderPlaneSubtitle(plane, null);
  renderSelected(plane);
  mapView.revealPlane(icao24, ui.coveredArea());

  const isCurrent = () => selected && selected.icao24 === icao24;
  fetchFlightRoute(plane.callsign).then(async (route) => {
    if (!isCurrent()) return;
    selected.route = route;
    const latest = planes.find((p) => p.icao24 === icao24);
    if (latest) renderSelected(latest);
    const airline = (route && route.airlineName) || (await fetchAirlineName(plane.callsign));
    if (isCurrent()) ui.renderPlaneSubtitle(plane, airline);
  });
  fetchPlanePhoto(icao24).then((photo) => {
    if (isCurrent()) ui.renderPhoto(photo);
  });
}

function renderSelected(plane) {
  ui.renderPlane(plane);
  ui.renderRoute(selected.route, plane);
  if (selected.route) {
    mapView.showRoute(selected.route.origin, selected.route.destination, { lat: plane.latitude, lon: plane.longitude });
  }
}

function clearSelection() {
  if (!selected) return;
  selected = null;
  setFollowing(false);
  mapView.selectPlane(null);
  mapView.clearRoute();
}

function setFollowing(on) {
  isFollowing = on && selected !== null;
  ui.setFollowing(isFollowing);
  if (isFollowing) mapView.centerPlane(selected.icao24, ui.coveredArea());
}

function openPlaneFromNotification(icao24) {
  if (planes.some((plane) => plane.icao24 === icao24)) selectPlane(icao24);
  else openView("log");
}

// --- zone -----------------------------------------------------------------------

function handleMapClick(lat, lon) {
  if (isMovingZone) {
    setMovingZone(false);
    moveZone(lat, lon);
  } else {
    openView(null);
  }
}

function setMovingZone(on) {
  isMovingZone = on;
  ui.setMoveMode(on);
  if (on) openView(null);
}

function moveZone(lat, lon) {
  updateConfig({ zoneLat: lat, zoneLon: lon });
  mapView.setZoneCircle(lat, lon, config.radiusKm);
  mapView.ensureZoneVisible(ui.coveredArea());
  refreshPlaneStates();
  syncPushZone(config, onPushLost);
  ui.showToast("A figyelő zóna áthelyezve.");
}

function onZoneSliderInput() {
  updateConfig(ui.readZoneSliders());
  ui.renderZoneLabels(config);
  mapView.setZoneCircle(config.zoneLat, config.zoneLon, config.radiusKm);
  refreshPlaneStates();
  syncPushZone(config, onPushLost);
}

function locateUser() {
  return new Promise((resolve) => {
    if (!navigator.geolocation) {
      ui.showToast("Ez a böngésző nem tud helyet meghatározni.");
      resolve(null);
      return;
    }
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        mapView.showUserLocation(coords.latitude, coords.longitude);
        resolve({ lat: coords.latitude, lon: coords.longitude });
      },
      (error) => {
        ui.showToast(
          error.code === error.PERMISSION_DENIED
            ? "A helyhozzáférés le van tiltva. A böngésző vagy a telefon beállításaiban engedélyezheted."
            : "Most nem sikerült meghatározni a helyedet.",
        );
        resolve(null);
      },
      { timeout: 10000, maximumAge: 60000 },
    );
  });
}

// --- notifications and settings ----------------------------------------------------

function notificationHint() {
  if (!isNotificationSupported()) {
    const isIos = /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Mac/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
    return isIos
      ? "iPhone-on előbb telepítsd: Safari → Megosztás → Főképernyőhöz adás, majd onnan nyisd meg."
      : "Ez a böngésző nem támogatja az értesítéseket.";
  }
  if (Notification.permission === "denied") {
    return "Az értesítések le vannak tiltva ehhez az oldalhoz. A böngésző vagy a telefon beállításaiban engedélyezheted.";
  }
  if (!areNotificationsEnabled()) return "Bekapcsoláskor a zónád helye a szerverre kerül, hogy bezárt appnál is szólhasson.";
  if (isPushPending()) return "Feliratkozás a szerveren… Első alkalommal fél percig is eltarthat.";
  return isPushActive()
    ? "Bezárt appnál is szól, legfeljebb kb. 1 perc késéssel."
    : "Most csak addig szól, amíg az app nyitva van.";
}

function refreshNotificationSettings() {
  ui.renderNotificationSettings({
    enabled: areNotificationsEnabled(),
    supported: isNotificationSupported() && Notification.permission !== "denied",
    hint: notificationHint(),
  });
}

async function onNotifToggle(event) {
  if (!event.target.checked) {
    setNotificationsEnabled(false);
    disablePush();
  } else if ((await requestNotificationPermission()) === "granted") {
    setNotificationsEnabled(true);
    // Planes already inside were recorded as "entered" while alerts were
    // off; forget them so the next poll announces them too.
    zoneTracker.clear();
    const enabling = enablePush(config);
    refreshNotificationSettings();
    await enabling;
    // Switched off again while that was in progress.
    if (!areNotificationsEnabled()) disablePush();
  }
  refreshNotificationSettings();
}

function onPushLost() {
  refreshNotificationSettings();
  ui.showToast("A zóna új helyét nem sikerült elküldeni a szervernek. Ellenőrizd a netkapcsolatot, és nyisd meg újra az appot.");
}

async function onTestNotification() {
  if (!isPushActive()) {
    showAppNotification({ title: "Próbaértesítés", body: "Működik! Így szól majd, ha gép lép a zónádba." });
    return;
  }
  try {
    await sendTestPush();
  } catch {
    ui.showToast("A szerver most nem tudott értesítést küldeni.");
  }
}

/** Puts alerts that arrived while the app was closed into the log. */
async function collectReceivedAlerts() {
  const alerts = await takeReceivedAlerts();
  if (alerts.length === 0) return;
  alerts.forEach(addAlert);
  refreshLog();
}

function refreshLog() {
  if (view === "log" && document.visibilityState === "visible") {
    markAlertsSeen();
    ui.renderAlertLog(getAlertLog());
  }
  ui.setLogBadge(unseenAlertCount());
}

function onSaveAdvanced(event) {
  event.preventDefault();
  const candidate = { ...config, ...ui.readAdvancedForm() };
  const errors = validateConfig(candidate);
  ui.showConfigErrors(errors);
  if (errors.length > 0) return;

  updateConfig(candidate);
  startMonitoring();
  ui.showToast("Beállítások mentve.");
}

// --- polling --------------------------------------------------------------------------

/** Also restarts a running loop, polling immediately. */
function startMonitoring() {
  cancelPoll();
  isPolling = true;
  ui.setMonitoringButton(true);
  if (!hasData) ui.setConnectionState("connecting");
  runPollCycle(pollSession);
}

function stopMonitoring() {
  cancelPoll();
  isPolling = false;
  ui.setMonitoringButton(false);
  ui.setConnectionState("paused");
}

function cancelPoll() {
  pollSession += 1;
  clearTimeout(pollTimer);
}

/** Distance and colour category of a plane relative to the current zone. */
function classify(plane) {
  const distanceKm = haversineDistanceKm(config.zoneLat, config.zoneLon, plane.latitude, plane.longitude);
  let state = "transit";
  if (distanceKm <= config.radiusKm && plane.altitudeM <= config.altitudeLimitM) state = "alert";
  else if (
    plane.altitudeM <= DOMESTIC_ALTITUDE_M &&
    haversineDistanceKm(BUDAPEST_AIRPORT.lat, BUDAPEST_AIRPORT.lon, plane.latitude, plane.longitude) <= DOMESTIC_RADIUS_KM
  )
    state = "domestic";
  return { ...plane, distanceKm, state };
}

/** Applies a changed zone to the planes on screen without waiting for the next poll. */
function refreshPlaneStates() {
  planes = planes.map(classify);
  for (const plane of planes) mapView.setPlaneState(plane.icao24, plane.state);
  renderPanels();
}

function renderPanels() {
  if (hasData) ui.setStatus(planes.length, planes.filter((plane) => plane.state === "alert").length);
  if (view === "list") renderList();
  if (view === "plane") {
    const plane = planes.find((p) => p.icao24 === selected.icao24);
    if (plane) renderSelected(plane);
  }
}

async function runPollCycle(session) {
  try {
    const states = await fetchStatesInBox(config.proxyUrl, HUNGARY_BBOX);
    if (session !== pollSession) return;

    planes = states.filter((plane) => plane.altitudeM != null && !plane.onGround).map(classify);
    hasData = true;
    for (const plane of planes) mapView.upsertPlane(plane, plane.state);
    mapView.removeStalePlanes(new Set(planes.map((plane) => plane.icao24)));

    const { entered } = zoneTracker.update(planes.filter((plane) => plane.state === "alert"));
    entered.forEach(announce);

    if (selected && !planes.some((plane) => plane.icao24 === selected.icao24)) {
      openView(null);
      ui.showToast("A kiválasztott gép eltűnt a radarról.");
    }
    renderPanels();
    if (isFollowing) mapView.centerPlane(selected.icao24, ui.coveredArea());
    if (pendingPlane) {
      openPlaneFromNotification(pendingPlane);
      pendingPlane = null;
    }

    ui.setStatusUpdated(new Date());
    ui.setConnectionState("live");
    ui.setStatusError(null);
  } catch (err) {
    if (session !== pollSession) return;
    ui.setConnectionState("error");
    ui.setStatusError(err instanceof AdsbError ? err.message : `Váratlan hiba: ${err.message || err}`);
  }

  pollTimer = setTimeout(() => runPollCycle(pollSession), config.refreshIntervalSec * 1000);
}

/** A plane just entered the zone: notify and log it. */
async function announce(plane) {
  const text = await describePlane(plane);
  addAlert({ icao24: plane.icao24, ...text });
  refreshLog();
  // With push on, the server sends the notification; a second one from here
  // would only repeat it.
  if (isPushActive()) ui.showToast(`${text.title}: ${text.body}`);
  else await showAppNotification({ ...text, icao24: plane.icao24 });
}

init();
