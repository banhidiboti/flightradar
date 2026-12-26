import { loadConfig, saveConfig, validateConfig, HUNGARY_BBOX, MAP_INITIAL_VIEW } from "./config.js";
import { haversineDistanceKm } from "./geo.js";
import { fetchStatesInBox, AdsbError } from "./adsbClient.js";
import { ZoneTracker } from "./zoneTracker.js";
import {
  areNotificationsEnabled,
  setNotificationsEnabled,
  requestNotificationPermission,
  notifyPlaneEntered,
  isNotificationSupported,
  registerNotificationServiceWorker,
} from "./notifications.js";
import { createMapView } from "./mapView.js";
import { fetchFlightRoute } from "./flightLookup.js";
import { BUDAPEST_AIRPORT, DOMESTIC_RADIUS_KM, DOMESTIC_ALTITUDE_M } from "./airports.js";
import {
  fillConfigForm,
  readConfigForm,
  showConfigErrors,
  setMonitoringButtonState,
  setNotifToggleState,
  setStatusCount,
  setStatusUpdated,
  setStatusNext,
  setStatusError,
  openSidePanel,
  closeSidePanel,
  toggleControlPanel,
  setSidePanelLoadingRoute,
  setSidePanelRoute,
  showAirportPanel,
} from "./ui.js";

const zoneTracker = new ZoneTracker();
let currentConfig = loadConfig();
let pollTimer = null;
let countdownTimer = null;
let secondsUntilNextPoll = 0;
let isPolling = false;
/** Bumped on every stop, so a request still in flight from before can't restart its own poll loop. */
let pollSession = 0;
let lastSelectedIcao24 = null;
let lastSelectedRoute = null;
let isAirportViewActive = false;
/** Full plane list from the most recent poll cycle, with distances attached - reused by the airport flight list. */
let lastWithDistance = [];

const mapView = createMapView({
  onPlaneClick: handlePlaneClick,
  onZoneRelocate: handleZoneRelocate,
  onAirportClick: handleAirportClick,
});

function init() {
  registerNotificationServiceWorker();

  mapView.init("map", MAP_INITIAL_VIEW);
  mapView.setZoneCircle(currentConfig.zoneLat, currentConfig.zoneLon, currentConfig.radiusKm);
  mapView.addAirportMarker(BUDAPEST_AIRPORT);

  fillConfigForm(currentConfig);
  setMonitoringButtonState(false, Boolean(currentConfig.proxyUrl));
  setNotifToggleState(areNotificationsEnabled(), !isNotificationSupported());

  document.getElementById("config-form").addEventListener("submit", onSaveConfig);
  document.getElementById("toggle-monitoring").addEventListener("click", onToggleMonitoring);
  document.getElementById("notif-toggle").addEventListener("change", onNotifToggle);
  document.getElementById("control-toggle").addEventListener("click", toggleControlPanel);
  document.getElementById("side-panel-close").addEventListener("click", () => {
    closeSidePanelView();
  });

  if (validateConfig(currentConfig).length === 0) {
    startMonitoring();
  }

  // Small screens don't have room for a floating settings panel and the
  // map at once - start collapsed so the map/planes are visible right
  // away; the gear icon still opens it on demand.
  if (window.matchMedia("(max-width: 640px)").matches) {
    toggleControlPanel();
  }
}

function closeSidePanelView() {
  lastSelectedIcao24 = null;
  lastSelectedRoute = null;
  isAirportViewActive = false;
  closeSidePanel();
  mapView.clearRoute();
}

function onSaveConfig(event) {
  event.preventDefault();
  const candidate = readConfigForm();
  const errors = validateConfig(candidate);
  showConfigErrors(errors);
  if (errors.length > 0) return;

  currentConfig = candidate;
  saveConfig(currentConfig);
  mapView.setZoneCircle(currentConfig.zoneLat, currentConfig.zoneLon, currentConfig.radiusKm);
  setMonitoringButtonState(isPolling, true);
}

function handleZoneRelocate(lat, lon) {
  currentConfig = { ...currentConfig, zoneLat: lat, zoneLon: lon };
  saveConfig(currentConfig);
  mapView.setZoneCircle(lat, lon, currentConfig.radiusKm);
  document.getElementById("zoneLat").value = lat.toFixed(4);
  document.getElementById("zoneLon").value = lon.toFixed(4);
}

function handleAirportClick(airport) {
  lastSelectedIcao24 = null;
  lastSelectedRoute = null;
  mapView.clearRoute();
  isAirportViewActive = true;
  renderAirportPanel(airport);
}

function renderAirportPanel(airport) {
  const domesticPlanes = lastWithDistance
    .filter((plane) => plane.distanceToBudKm <= DOMESTIC_RADIUS_KM && plane.altitudeM <= DOMESTIC_ALTITUDE_M)
    .sort((a, b) => a.distanceToBudKm - b.distanceToBudKm);
  showAirportPanel(airport, domesticPlanes, handleAirportFlightSelect);
}

function handleAirportFlightSelect(icao24) {
  const plane = lastWithDistance.find((p) => p.icao24 === icao24);
  if (plane) handlePlaneClick(plane);
}

function handlePlaneClick(plane) {
  isAirportViewActive = false;
  lastSelectedIcao24 = plane.icao24;
  lastSelectedRoute = null;
  const distanceKm = haversineDistanceKm(currentConfig.zoneLat, currentConfig.zoneLon, plane.latitude, plane.longitude);
  openSidePanel(plane, distanceKm);
  setSidePanelLoadingRoute();
  mapView.clearRoute();

  fetchFlightRoute(plane.callsign).then((route) => {
    if (lastSelectedIcao24 !== plane.icao24) return;
    setSidePanelRoute(route);
    lastSelectedRoute = route;
    if (route) {
      mapView.showRoute(route.origin, route.destination, { lat: plane.latitude, lon: plane.longitude });
    }
  });
}

function onToggleMonitoring() {
  if (isPolling) {
    stopMonitoring();
  } else {
    startMonitoring();
  }
}

async function onNotifToggle(event) {
  if (!event.target.checked) {
    setNotificationsEnabled(false);
    return;
  }
  try {
    const result = await requestNotificationPermission();
    event.target.checked = result === "granted";
    if (result === "granted") {
      setNotificationsEnabled(true);
      // Planes already inside were recorded as "entered" while alerts were
      // off; forget them so the next poll announces them too.
      zoneTracker.clear();
    } else {
      setStatusError("Az értesítések engedélye nincs megadva a böngészőben.");
    }
  } catch (err) {
    event.target.checked = false;
    setStatusError(err.message || String(err));
  }
}

function startMonitoring() {
  isPolling = true;
  setMonitoringButtonState(true, true);
  runPollCycle(pollSession);
}

function stopMonitoring() {
  isPolling = false;
  pollSession += 1;
  setMonitoringButtonState(false, true);
  if (pollTimer) clearTimeout(pollTimer);
  if (countdownTimer) clearInterval(countdownTimer);
  pollTimer = null;
  countdownTimer = null;
  setStatusNext(null);
}

async function runPollCycle(session) {
  try {
    const states = await fetchStatesInBox(currentConfig.proxyUrl, HUNGARY_BBOX);
    if (session !== pollSession) return;
    const airborne = states.filter((plane) => plane.altitudeM != null && !plane.onGround);

    const withDistance = airborne.map((plane) => ({
      ...plane,
      distanceKm: haversineDistanceKm(currentConfig.zoneLat, currentConfig.zoneLon, plane.latitude, plane.longitude),
      distanceToBudKm: haversineDistanceKm(BUDAPEST_AIRPORT.lat, BUDAPEST_AIRPORT.lon, plane.latitude, plane.longitude),
    }));
    lastWithDistance = withDistance;

    const planesInZone = withDistance.filter(
      (plane) => plane.distanceKm <= currentConfig.radiusKm && plane.altitudeM <= currentConfig.altitudeLimitM,
    );

    const { entered } = zoneTracker.update(planesInZone);
    for (const plane of entered) {
      notifyPlaneEntered(plane, plane.distanceKm);
    }

    const inZoneIds = new Set(planesInZone.map((p) => p.icao24));
    const currentIds = new Set();
    for (const plane of withDistance) {
      currentIds.add(plane.icao24);
      const category = inZoneIds.has(plane.icao24)
        ? "alert"
        : plane.distanceToBudKm <= DOMESTIC_RADIUS_KM && plane.altitudeM <= DOMESTIC_ALTITUDE_M
          ? "domestic"
          : "transit";
      mapView.upsertPlane(plane, category);
    }
    mapView.removeStalePlanes(currentIds);

    if (isAirportViewActive) {
      renderAirportPanel(BUDAPEST_AIRPORT);
    }

    if (lastSelectedIcao24 && currentIds.has(lastSelectedIcao24)) {
      const selected = withDistance.find((p) => p.icao24 === lastSelectedIcao24);
      if (selected) {
        openSidePanel(selected, selected.distanceKm);
        if (lastSelectedRoute) {
          mapView.showRoute(lastSelectedRoute.origin, lastSelectedRoute.destination, {
            lat: selected.latitude,
            lon: selected.longitude,
          });
        }
      }
    } else if (lastSelectedIcao24) {
      closeSidePanelView();
    }

    setStatusCount(mapView.planeCount());
    setStatusUpdated(new Date());
    setStatusError(null);
  } catch (err) {
    if (session !== pollSession) return;
    const message = err instanceof AdsbError ? err.message : `Váratlan hiba: ${err.message || err}`;
    setStatusError(message);
  }

  scheduleNextPoll();
}

function scheduleNextPoll() {
  secondsUntilNextPoll = currentConfig.refreshIntervalSec;
  setStatusNext(secondsUntilNextPoll);

  if (countdownTimer) clearInterval(countdownTimer);
  countdownTimer = setInterval(() => {
    secondsUntilNextPoll -= 1;
    setStatusNext(Math.max(secondsUntilNextPoll, 0));
  }, 1000);

  pollTimer = setTimeout(() => runPollCycle(pollSession), currentConfig.refreshIntervalSec * 1000);
}

init();
