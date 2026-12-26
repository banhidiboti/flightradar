const EARTH_RADIUS_KM = 6371;

function toRad(deg) {
  return (deg * Math.PI) / 180;
}

export function haversineDistanceKm(lat1, lon1, lat2, lon2) {
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.sqrt(Math.min(1, a)));
}

/** [lat, lon] after flying `meters` along `headingDeg`. Flat-earth, fine for the few km between two polls. */
export function projectPosition(lat, lon, headingDeg, meters) {
  const degrees = meters / 1000 / ((Math.PI / 180) * EARTH_RADIUS_KM);
  const heading = toRad(headingDeg);
  return [lat + degrees * Math.cos(heading), lon + (degrees * Math.sin(heading)) / Math.cos(toRad(lat))];
}

const COMPASS = ["É", "ÉK", "K", "DK", "D", "DNy", "Ny", "ÉNy"];

/** 295 -> "ÉNy" */
export function compassPoint(headingDeg) {
  return COMPASS[Math.round((((headingDeg % 360) + 360) % 360) / 45) % 8];
}
