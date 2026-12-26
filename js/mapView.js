// Standard OpenStreetMap raster tiles, no API key required. The dark look
// is achieved with a CSS filter on the tile pane (see css/style.css,
// .leaflet-tile-pane) rather than a dedicated dark tile set, because the
// classic "free" CartoDB Dark Matter raster endpoint now requires a CARTO
// API key (it returns an HTTP 200 watermark placeholder without one). If
// you'd rather use real CARTO Dark Matter tiles, get a free key at
// https://carto.com/ and swap this URL for
// `https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png?api_key=YOUR_KEY`
// (and remove the .leaflet-tile-pane filter in the CSS).
import { projectPosition } from "./geo.js";

const DARK_TILE_URL = "https://tile.openstreetmap.org/{z}/{x}/{y}.png";
const DARK_TILE_ATTRIBUTION =
  '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';

// Between polls planes keep flying along their last known heading and
// speed. Never further than this past the last real position, so a lost
// signal or a failing feed doesn't invent long flights.
const MAX_PROJECTION_SEC = 40;
// A new real position rarely matches the projected one exactly; the
// difference is eased out over this long instead of jumping.
const CORRECTION_MS = 1500;
const LABEL_MIN_ZOOM = 9;
const MAX_TRAIL_POINTS = 300;

// Classic top-down airplane silhouette (the well-known Material Design
// "flight" glyph), nose pointing north (0deg / up) in a 24x24 viewBox, so
// a CSS rotate(headingDeg) aligns it with true_track. fill="currentColor"
// is required - without it SVG defaults to solid black, ignoring the CSS
// `color` set on the wrapping div entirely.
const PLANE_SVG = `
<svg viewBox="0 0 24 24" width="22" height="22" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
  <path fill="currentColor" d="M21,16V14L13,9V3.5C13,2.67 12.33,2 11.5,2C10.67,2 10,2.67 10,3.5V9L2,14V16L10,13.5V19L7.5,20.5V22L11.5,21L15.5,22V20.5L13,19V13.5L21,16Z" />
</svg>`;

const AIRPORT_SVG = `
<svg viewBox="0 0 24 24" width="24" height="24" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
  <circle cx="12" cy="12" r="10" fill="#0f172a" stroke="currentColor" stroke-width="2" />
  <path fill="currentColor" d="M12 6 L13 11 L18 13 L18 14.2 L13 13 L13 17 L15 18.3 L15 19.3 L12 18.6 L9 19.3 L9 18.3 L11 17 L11 13 L6 14.2 L6 13 L11 11 Z" />
</svg>`;

/** Light aircraft/helicopters smaller, wide-bodies bigger (ADS-B emitter category). */
function iconScale(category) {
  if (category === "A1" || category === "A7" || /^B/.test(category || "")) return 0.78;
  if (category === "A5") return 1.3;
  return 1;
}

export function createMapView({ onPlaneClick, onMapClick, onAirportClick, onUserPan }) {
  let map = null;
  let zoneCircle = null;
  let userMarker = null;
  let routeLayerGroup = null;
  let trailLine = null;
  let selectedIcao24 = null;
  let isZooming = false;
  let lastFrame = 0;
  /** icao24 -> { marker, plane, state, fixedAt, offset, offsetAt, shown, trail } */
  const entries = new Map();

  function init(container, initialView) {
    map = L.map(container, { zoomControl: false, attributionControl: true }).setView(
      [initialView.lat, initialView.lon],
      initialView.zoom,
    );
    L.control.zoom({ position: "topright" }).addTo(map);

    L.tileLayer(DARK_TILE_URL, { attribution: DARK_TILE_ATTRIBUTION, maxZoom: 19 }).addTo(map);

    map.on("click", (e) => onMapClick(e.latlng.lat, e.latlng.lng));
    map.on("dragstart", () => onUserPan());
    map.on("zoomstart", () => {
      isZooming = true;
    });
    map.on("zoomend", () => {
      isZooming = false;
      updateLabelVisibility();
    });
    updateLabelVisibility();
    requestAnimationFrame(tick);
  }

  function updateLabelVisibility() {
    map.getContainer().classList.toggle("show-labels", map.getZoom() >= LABEL_MIN_ZOOM);
  }

  function addAirportMarker(airport) {
    const icon = L.divIcon({
      className: "airport-marker",
      html: `<div class="airport-marker-icon">${AIRPORT_SVG}</div>`,
      iconSize: [36, 36],
      iconAnchor: [18, 18],
    });
    L.marker([airport.lat, airport.lon], { icon, title: `${airport.name} (${airport.iata})` })
      .addTo(map)
      .on("click", () => onAirportClick(airport));
  }

  function setZoneCircle(lat, lon, radiusKm) {
    const radiusM = radiusKm * 1000;
    if (!zoneCircle) {
      zoneCircle = L.circle([lat, lon], {
        radius: radiusM,
        color: "#38bdf8",
        weight: 2,
        fillColor: "#38bdf8",
        fillOpacity: 0.08,
        interactive: false,
      }).addTo(map);
    } else {
      zoneCircle.setLatLng([lat, lon]);
      zoneCircle.setRadius(radiusM);
    }
  }

  /** `padding`: pixels covered by panels, `{ top, left, bottom }`. */
  function toLeafletPadding({ top, left, bottom }) {
    return { paddingTopLeft: [left + 24, top + 24], paddingBottomRight: [24, bottom + 24] };
  }

  function focusZone(padding) {
    map.fitBounds(zoneCircle.getBounds(), { ...toLeafletPadding(padding), maxZoom: 12 });
  }

  /** Moves the map only if part of the zone is off screen. */
  function ensureZoneVisible(padding) {
    if (!map.getBounds().contains(zoneCircle.getBounds())) focusZone(padding);
  }

  function showUserLocation(lat, lon) {
    if (!userMarker) {
      userMarker = L.circleMarker([lat, lon], {
        radius: 7,
        color: "#fff",
        weight: 2,
        fillColor: "#3b82f6",
        fillOpacity: 1,
        interactive: false,
      }).addTo(map);
    } else {
      userMarker.setLatLng([lat, lon]);
    }
  }

  function flyTo(lat, lon) {
    map.setView([lat, lon], Math.max(map.getZoom(), 10));
  }

  // --- planes -------------------------------------------------------------

  /** Where the plane should be right now, projected from its last real position. */
  function projected(entry, now) {
    const { plane } = entry;
    if (plane.velocityMs == null) return [plane.latitude, plane.longitude];
    const seconds = Math.min(MAX_PROJECTION_SEC, Math.max(0, (now - entry.fixedAt) / 1000));
    return projectPosition(plane.latitude, plane.longitude, plane.headingDeg, plane.velocityMs * seconds);
  }

  function place(entry, now) {
    const [lat, lon] = projected(entry, now);
    const fade = Math.max(0, 1 - (now - entry.offsetAt) / CORRECTION_MS);
    entry.shown = [lat + entry.offset[0] * fade, lon + entry.offset[1] * fade];
    entry.marker.setLatLng(entry.shown);
  }

  function tick(now) {
    requestAnimationFrame(tick);
    // Zoomed out a plane moves well under a pixel per second - save battery.
    const interval = map.getZoom() >= LABEL_MIN_ZOOM ? 80 : 400;
    if (isZooming || now - lastFrame < interval) return;
    lastFrame = now;
    for (const entry of entries.values()) place(entry, now);
    updateTrail();
  }

  /** @param {"alert"|"domestic"|"transit"} state */
  function applyLook(entry) {
    const el = entry.marker.getElement();
    if (!el) return;
    const { plane, state } = entry;
    el.className = el.className.replace(/ ?\b(alert|domestic|transit|selected)\b/g, "");
    el.classList.add(state);
    el.classList.toggle("selected", plane.icao24 === selectedIcao24);
    el.querySelector(".plane-marker-rotate").style.transform =
      `rotate(${plane.headingDeg}deg) scale(${iconScale(plane.category)})`;
    el.querySelector(".plane-label").textContent = plane.callsign;
    entry.marker.setZIndexOffset(plane.icao24 === selectedIcao24 ? 2000 : state === "alert" ? 1000 : 0);
  }

  /** Feeds in a freshly polled position. */
  function upsertPlane(plane, state) {
    const now = performance.now();
    const fixedAt = now - plane.positionAgeSec * 1000;
    let entry = entries.get(plane.icao24);

    if (!entry) {
      const marker = L.marker([plane.latitude, plane.longitude], {
        icon: L.divIcon({
          className: "plane-marker",
          html: `<div class="plane-marker-rotate">${PLANE_SVG}</div><span class="plane-label"></span>`,
          // Larger than the drawing, so it's easy to hit with a finger.
          iconSize: [36, 36],
          iconAnchor: [18, 18],
        }),
        riseOnHover: true,
      }).addTo(map);
      marker.on("click", () => onPlaneClick(plane.icao24));
      entry = { marker, plane, state, fixedAt, offset: [0, 0], offsetAt: 0, shown: null, trail: [] };
      entries.set(plane.icao24, entry);
    } else {
      const before = entry.shown;
      entry.plane = plane;
      entry.state = state;
      entry.fixedAt = fixedAt;
      const [lat, lon] = projected(entry, now);
      entry.offset = [before[0] - lat, before[1] - lon];
      entry.offsetAt = now;
    }

    const last = entry.trail[entry.trail.length - 1];
    if (!last || last[0] !== plane.latitude || last[1] !== plane.longitude) {
      entry.trail.push([plane.latitude, plane.longitude]);
      if (entry.trail.length > MAX_TRAIL_POINTS) entry.trail.shift();
    }

    place(entry, now);
    applyLook(entry);
  }

  /** Recolours a plane without new position data (e.g. the zone was changed). */
  function setPlaneState(icao24, state) {
    const entry = entries.get(icao24);
    if (!entry || entry.state === state) return;
    entry.state = state;
    applyLook(entry);
  }

  function removeStalePlanes(currentIcao24s) {
    for (const [icao24, entry] of Array.from(entries)) {
      if (!currentIcao24s.has(icao24)) {
        entry.marker.remove();
        entries.delete(icao24);
      }
    }
  }

  function selectPlane(icao24) {
    const previous = entries.get(selectedIcao24);
    selectedIcao24 = icao24;
    if (previous) applyLook(previous);
    const entry = entries.get(icao24);
    if (entry) applyLook(entry);
    updateTrail();
  }

  /** Brings a plane into the part of the map no panel covers. */
  function revealPlane(icao24, padding) {
    const entry = entries.get(icao24);
    if (entry) map.panInside(entry.shown, toLeafletPadding(padding));
  }

  function centerPlane(icao24, padding) {
    const entry = entries.get(icao24);
    if (!entry) return;
    const point = map.project(entry.shown).subtract([padding.left / 2, (padding.top - padding.bottom) / 2]);
    map.panTo(map.unproject(point));
  }

  /** The path actually observed since the app started tracking the selected plane. */
  function updateTrail() {
    const entry = entries.get(selectedIcao24);
    if (!entry) {
      if (trailLine) trailLine.remove();
      trailLine = null;
      return;
    }
    const points = [...entry.trail.slice(0, -1), entry.shown];
    if (!trailLine) {
      trailLine = L.polyline(points, { color: "#fde047", weight: 3, opacity: 0.9, interactive: false }).addTo(map);
    } else {
      trailLine.setLatLngs(points);
    }
  }

  /**
   * Straight-line sketch of the route: solid from the origin airport to the
   * plane, dashed from there to the destination. Not the track actually
   * flown - no free source offers that.
   */
  function showRoute(origin, destination, current) {
    clearRoute();
    routeLayerGroup = L.layerGroup().addTo(map);
    const leg = (airport, color, dashArray) => {
      if (!airport || !Number.isFinite(airport.lat) || !Number.isFinite(airport.lon)) return;
      const position = [airport.lat, airport.lon];
      L.circleMarker(position, { radius: 5, color, fillColor: color, fillOpacity: 1, interactive: false }).addTo(routeLayerGroup);
      L.polyline([position, [current.lat, current.lon]], { color, weight: 2, opacity: 0.6, dashArray, interactive: false }).addTo(routeLayerGroup);
    };
    leg(origin, "#38bdf8", null);
    leg(destination, "#4ade80", "6 6");
  }

  function clearRoute() {
    if (routeLayerGroup) routeLayerGroup.remove();
    routeLayerGroup = null;
  }

  return {
    init,
    addAirportMarker,
    setZoneCircle,
    focusZone,
    ensureZoneVisible,
    showUserLocation,
    flyTo,
    upsertPlane,
    setPlaneState,
    removeStalePlanes,
    selectPlane,
    revealPlane,
    centerPlane,
    showRoute,
    clearRoute,
  };
}
