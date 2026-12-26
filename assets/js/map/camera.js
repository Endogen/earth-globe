import { normalizeLongitude } from "../utils/formatters.js?v=0.6.0";

const TILE_SIZE = 512;
// MapLibre's default vertical field of view puts the camera 1.5 viewport heights from the map centre.
const CAMERA_DISTANCE_IN_HEIGHTS = 1.5;
const MIN_GLOBE_DIAMETER = 180;

export const easeOutCubic = (t) => 1 - (1 - t) ** 3;
export const easeInOutCubic = (t) => (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2);

/** Zoom at which the whole globe spans `fill` of the free area left between the interface panels. */
export function getGlobeFitZoom({ width, height, padding = {}, latitude = 0, fill = 0.86 }) {
  const freeWidth = width - (padding.left ?? 0) - (padding.right ?? 0);
  const freeHeight = height - (padding.top ?? 0) - (padding.bottom ?? 0);
  const silhouette = Math.max(MIN_GLOBE_DIAMETER, Math.min(freeWidth, freeHeight) * fill) / 2;
  const distance = CAMERA_DISTANCE_IN_HEIGHTS * Math.max(1, height);
  // A sphere of radius R seen from `distance` above its surface has a silhouette of
  // distance * R / sqrt(distance² + 2 * distance * R). Solve that for R.
  const s2 = silhouette ** 2;
  const radius = (s2 + silhouette * Math.sqrt(s2 + distance ** 2)) / distance;
  const worldSize = 2 * Math.PI * radius * Math.cos((latitude * Math.PI) / 180);
  return Math.log2(worldSize / TILE_SIZE);
}

/** Rough longitude of a clock's UTC offset (as returned by Date#getTimezoneOffset). */
export function getTimezoneLongitude(offsetMinutes = new Date().getTimezoneOffset()) {
  return normalizeLongitude(-offsetMinutes / 4);
}

/** `home`, turned a little towards the Sun: the user's region stays in view and more of the globe is lit. */
export function getOpeningLongitude(home, subsolarLongitude, maxTurn = 24) {
  const towardsSun = normalizeLongitude(subsolarLongitude - home);
  return normalizeLongitude(home + Math.min(maxTurn, Math.max(-maxTurn, towardsSun)));
}

/** Flight time that grows with the distance and the height change, but never drags. */
export function getFlightDuration({ degrees, zoomChange }) {
  const travel = Math.min(1, Math.abs(degrees) / 120);
  const climb = Math.min(1, Math.abs(zoomChange) / 10);
  return Math.round(700 + 1500 * travel + 1700 * climb);
}
