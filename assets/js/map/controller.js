import { normalizeCoordinates, normalizeLongitude } from "../utils/formatters.js?v=0.6.0";
import { createFallbackStyle, FIRST_OVERLAY_LAYER_ID, loadBaseStyle } from "./base-style.js?v=0.6.0";
import {
  easeInOutCubic,
  easeOutCubic,
  getFlightDuration,
  getGlobeFitZoom,
  getOpeningLongitude,
  getTimezoneLongitude
} from "./camera.js?v=0.6.0";
import { EarthLayer } from "./earth-layer.js?v=0.6.0";
import {
  accuracyToFeatureCollection,
  currentLocationToFeatureCollection,
  emptyFeatureCollection,
  pointsToFeatureCollection,
  trackedDevicesToFeatureCollection
} from "./geojson.js?v=0.6.0";
import { getSolarElevation, getSolarPosition, smoothStep } from "./solar.js?v=0.6.0";

const POINT_SOURCE_ID = "points";
const ACCURACY_SOURCE_ID = "accuracy";
const CURRENT_LOCATION_SOURCE_ID = "current-location";
const TRACKED_DEVICE_SOURCE_ID = "tracked-devices";
const POINT_CORE_LAYER_ID = "points-core";
const POINT_LAYER_IDS = [POINT_CORE_LAYER_ID, "points-label"];
const DEVICE_LAYER_IDS = ["tracked-devices-core", "tracked-devices-label"];
const LOCATION_LAYER_IDS = ["current-location-core"];
const INTERACTIVE_LAYER_IDS = [...POINT_LAYER_IDS, ...DEVICE_LAYER_IDS, ...LOCATION_LAYER_IDS];
const LOCATION_COLOR = "#7cc4ff";
const DEVICE_COLOR = "#6fe0a8";

// Seconds for auto-rotation to ease between standing still and full speed.
const ROTATION_RAMP_SECONDS = 1.6;
// Longest frame gap that still advances an animation, so a stalled tab does not jump the globe.
const MAX_FRAME_MS = 100;
const VIEW_SHIFT_MS = 620;
const ROTATION_RESUME_MS = 900;
const PLACE_ZOOM = 13;
const LOCATION_ZOOM = 14.8;
const NO_PADDING = { top: 0, right: 0, bottom: 0, left: 0 };

const mix = (from, to, amount) => from + (to - from) * amount;

function interpolateColor(from, to, amount) {
  const safeAmount = Math.min(1, Math.max(0, amount));
  const channels = (color) => color.match(/[\da-f]{2}/gi).map((value) => Number.parseInt(value, 16));
  const target = channels(to);
  return `rgb(${channels(from).map((value, index) => Math.round(mix(value, target[index], safeAmount))).join(", ")})`;
}

/** Degrees of longitude to advance this frame; eases in after a pause and slows as the camera zooms in. */
export function getRotationStep({ degreesPerSecond, zoom, maxZoom, elapsedMs, rampProgress }) {
  if (zoom > maxZoom || elapsedMs <= 0) return 0;
  const zoomFactor = Math.max((maxZoom - zoom) / maxZoom, 0.2);
  const ramp = smoothStep(0, 1, rampProgress);
  return degreesPerSecond * zoomFactor * ramp * (Math.min(elapsedMs, MAX_FRAME_MS) / 1000);
}

export function getWrappedPointCoordinates(points) {
  if (points.length < 2) {
    return points.map((point) => [normalizeLongitude(point.longitude), point.latitude]);
  }

  const sortedLongitudes = points
    .map((point) => normalizeLongitude(point.longitude))
    .sort((left, right) => left - right);
  let largestGap = -1;
  let gapStartIndex = 0;

  sortedLongitudes.forEach((longitude, index) => {
    const nextLongitude = index === sortedLongitudes.length - 1 ? sortedLongitudes[0] + 360 : sortedLongitudes[index + 1];
    const gap = nextLongitude - longitude;
    if (gap > largestGap) {
      largestGap = gap;
      gapStartIndex = index;
    }
  });

  const intervalStart = sortedLongitudes[(gapStartIndex + 1) % sortedLongitudes.length];
  return points.map((point) => {
    let longitude = normalizeLongitude(point.longitude);
    if (longitude < intervalStart) {
      longitude += 360;
    }
    return [longitude, point.latitude];
  });
}

/**
 * Owns the map. Emits:
 * - `pick` { latitude, longitude, quick } when empty map is clicked (`quick` with Shift held)
 * - `select` { kind: "point" | "device" | "me", id } when a marker is clicked
 * - `pointmove` { id, latitude, longitude } after a point was dragged
 * - `pointremove` { id } when a point is Alt-clicked
 * - `cardclose` when the user dismisses the place card
 * - `camera` whenever the view changes
 */
export class MapController extends EventTarget {
  constructor({ containerId }) {
    super();
    this.containerId = containerId;
    this.map = null;
    this.points = [];
    this.trackedDevices = [];
    this.currentLocation = null;
    this.draft = null;
    this.draftMarker = null;
    this.card = null;
    this.configuredMinZoom = 0;
    this.deviceSourceKey = null;
    this.solarPosition = getSolarPosition();
    this.solarLive = true;
    this.earthLayer = null;

    this.reducedMotion = globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
    this.home = { latitude: 18, bearing: 0, pitch: 0 };
    this.atHome = true;
    this.padding = { ...NO_PADDING };
    this.viewShift = null;

    this.rotationEnabled = true;
    this.rotationHeld = false;
    this.rotationDegreesPerSecond = 2.8;
    this.rotationMaxZoom = 3.4;
    this.rotationRamp = 0;
    this.userInteracting = false;
    this.selfMoving = false;
    this.resumeTimer = null;
    this.frame = null;
    this.lastFrameTime = null;
    this.dragState = null;
    this.suppressNextMapClick = false;
    this.visibilityHandler = () => this.#startLoop();
  }

  /** Builds the map and resolves once the globe is ready to be shown. */
  async mount(config, { padding = NO_PADDING } = {}) {
    if (!globalThis.maplibregl) {
      throw new Error("The map library could not be loaded.");
    }
    this.home = config.initial_view;
    this.configuredMinZoom = config.initial_view.min_zoom;
    this.padding = { ...NO_PADDING, ...padding };
    this.rotationEnabled = config.rotation.enabled && !this.reducedMotion;
    this.rotationDegreesPerSecond = config.rotation.degrees_per_second;
    this.rotationMaxZoom = config.rotation.max_zoom;

    this.earthLayer = new EarthLayer({ solarPosition: this.solarPosition, live: this.solarLive });
    let style;
    let baseMapAvailable = true;
    try {
      style = await loadBaseStyle(config.map_style_url);
    } catch (error) {
      console.warn("The street map is unavailable; showing the globe on its own.", error);
      style = createFallbackStyle();
      baseMapAvailable = false;
    }

    const view = this.#homeView();
    this.map = new globalThis.maplibregl.Map({
      container: this.containerId,
      style,
      center: view.center,
      zoom: view.zoom,
      minZoom: this.#minZoomFor(view.zoom),
      maxZoom: config.initial_view.max_zoom,
      bearing: view.bearing,
      pitch: view.pitch,
      // Beyond 2x the extra pixels are invisible, but every one of them is shaded.
      pixelRatio: Math.min(globalThis.devicePixelRatio || 1, 2),
      canvasContextAttributes: { antialias: true, powerPreference: "high-performance" },
      attributionControl: false,
      fadeDuration: 240,
      renderWorldCopies: true
    });
    this.map.setPadding(this.padding);
    this.map.addControl(
      new globalThis.maplibregl.AttributionControl({ compact: true, customAttribution: config.custom_attribution }),
      "bottom-right"
    );
    // The style names a few shop icons that its sprite sheet lacks; their labels do without.
    this.map.on("styleimagemissing", ({ id }) => {
      if (!this.map.hasImage(id)) this.map.addImage(id, { width: 1, height: 1, data: new Uint8Array(4) });
    });
    // Single tiles can fail without consequence, and the map retries them by itself.
    this.map.on("error", ({ error }) => console.warn("Map:", error?.message ?? error));

    await this.#untilVisible(this.map.once("style.load"), "The map did not start within 20 seconds.");
    this.#installLayers();
    this.#bindInteractions();
    this.#updateLocalSky();
    await this.#untilVisible(this.earthLayer.ready, "The globe imagery did not load within 20 seconds.").catch((error) => {
      // The globe still works without its photograph, so show it rather than nothing.
      console.warn(error.message);
    });
    return { baseMapAvailable };
  }

  /** Opening move: the globe settles into place while the page fades in. */
  reveal() {
    if (!this.map) return;
    document.addEventListener("visibilitychange", this.visibilityHandler);
    const view = this.#homeView();
    if (!this.reducedMotion) {
      this.map.jumpTo({ ...view, center: [view.center[0] + 38, view.center[1] - 6], zoom: view.zoom - 0.55 });
      this.map.easeTo({ ...view, padding: this.padding, duration: 2400, easing: easeOutCubic });
    }
    this.#startLoop();
  }

  setPoints(points) {
    this.points = points;
    this.#syncPoints();
  }

  setCurrentLocation(location) {
    this.currentLocation = location;
    this.map?.getSource(CURRENT_LOCATION_SOURCE_ID)?.setData(currentLocationToFeatureCollection(location));
    this.#syncAccuracy();
  }

  setTrackedDevices(devices) {
    this.trackedDevices = devices;
    const key = JSON.stringify(devices.map(({ id, name, latest_location }) => ({ id, name, latest_location })));
    if (this.deviceSourceKey === key) return;
    this.deviceSourceKey = key;
    this.map?.getSource(TRACKED_DEVICE_SOURCE_ID)?.setData(trackedDevicesToFeatureCollection(devices));
    this.#syncAccuracy();
  }

  setSolarDate(value, { live = false } = {}) {
    this.solarPosition = getSolarPosition(value);
    this.solarLive = live;
    this.earthLayer?.setSun(this.solarPosition, { live });
    this.#updateLocalSky();
    return this.solarPosition;
  }

  getSolarElevationAt({ latitude, longitude }) {
    return getSolarElevation(this.solarPosition, latitude, longitude);
  }

  /** The place in the middle of the visible part of the map. */
  getViewCentre() {
    const center = this.map?.getCenter();
    return center ? normalizeCoordinates({ latitude: center.lat, longitude: center.lng }) : null;
  }

  setRotationEnabled(enabled) {
    this.rotationEnabled = enabled;
  }

  /** Holds the globe still while something on it is being looked at or edited. */
  setRotationHeld(held) {
    this.rotationHeld = held;
  }

  /** Space covered by interface panels. The view glides so that the globe stays centred in what is left. */
  setPadding(padding, { animate = true } = {}) {
    const next = { ...NO_PADDING, ...padding };
    if (Object.keys(next).every((side) => next[side] === this.padding[side])) return;
    this.padding = next;
    if (!this.map) return;
    const fit = this.#homeView().zoom;
    this.map.setMinZoom(Math.min(this.#minZoomFor(fit), this.map.getZoom()));
    const zoom = this.atHome ? fit : null;
    if (!animate || this.reducedMotion) {
      this.#moveSelf({ padding: next, ...(zoom === null ? {} : { zoom }) });
      return;
    }
    this.viewShift = { from: null, zoom, elapsed: 0 };
  }

  zoomBy(amount) {
    if (!this.map) return;
    this.atHome = false;
    // Repeated clicks build on the zoom being animated towards, not on wherever it has got to.
    const base = this.map.isZooming() && this.zoomTarget !== undefined ? this.zoomTarget : this.map.getZoom();
    this.zoomTarget = Math.min(this.map.getMaxZoom(), Math.max(this.map.getMinZoom(), base + amount));
    this.map.easeTo({ zoom: this.zoomTarget, padding: this.padding, duration: 420, easing: easeOutCubic });
  }

  resetNorth() {
    this.map?.easeTo({ bearing: 0, pitch: 0, padding: this.padding, duration: 600, easing: easeInOutCubic });
  }

  resetView({ animate = true } = {}) {
    if (!this.map) return;
    const view = this.#homeView();
    this.viewShift = null;
    if (animate) {
      this.#flyTo(view);
    } else {
      this.map.jumpTo({ ...view, padding: this.padding });
    }
    this.atHome = true;
  }

  framePoints(points = this.points) {
    if (!this.map || points.length === 0) return;
    if (points.length === 1) {
      this.focusPoint(points[0]);
      return;
    }
    const bounds = new globalThis.maplibregl.LngLatBounds();
    getWrappedPointCoordinates(points).forEach((coordinates) => bounds.extend(coordinates));
    // Bounds wider than a hemisphere have no useful fit on a sphere: show the whole globe over their middle.
    const homeZoom = this.#homeView().zoom;
    const { lng, lat } = bounds.getCenter();
    if (bounds.getEast() - bounds.getWest() > 100) {
      this.#flyTo({ center: [lng, Math.min(50, Math.max(-50, lat))], zoom: homeZoom });
      return;
    }
    const camera = this.map.cameraForBounds(bounds, { padding: 70, maxZoom: PLACE_ZOOM });
    this.#flyTo({ center: camera?.center ?? [lng, lat], zoom: Math.max(homeZoom, camera?.zoom ?? homeZoom) });
  }

  focusPoint(point) {
    this.#flyTo({ center: [point.longitude, point.latitude], zoom: Math.max(this.map?.getZoom() ?? 0, PLACE_ZOOM) });
  }

  focusLocation(location) {
    this.#flyTo({ center: [location.longitude, location.latitude], zoom: Math.max(this.map?.getZoom() ?? 0, LOCATION_ZOOM) });
  }

  /**
   * Shows the unsaved position being chosen or edited, or clears it with null.
   * `replacesId` hides the saved point that the draft stands in for.
   */
  setDraft(draft) {
    const previousId = this.draft?.replacesId ?? null;
    this.draft = draft;
    if ((draft?.replacesId ?? null) !== previousId) this.#syncPoints();
    if (!this.map) return;
    if (!draft) {
      this.draftMarker?.remove();
      this.draftMarker = null;
      return;
    }
    const position = [draft.longitude, draft.latitude];
    if (!this.draftMarker) {
      const element = document.createElement("div");
      element.className = "draft-pin";
      element.append(document.createElement("span"));
      this.draftMarker = new globalThis.maplibregl.Marker({ element, opacityWhenCovered: "0" })
        .setLngLat(position)
        .addTo(this.map);
    }
    this.draftMarker.setLngLat(position);
    this.draftMarker.getElement().style.setProperty("--pin", draft.color);
  }

  /** Opens the card that describes a place, replacing any open one. Its title stands in for the map label. */
  showCard({ kind, id, latitude, longitude }, content, { offset = 18 } = {}) {
    if (!this.map) return;
    this.closeCard();
    const card = new globalThis.maplibregl.Popup({
      className: "place-popup",
      closeButton: false,
      closeOnClick: false,
      focusAfterOpen: false,
      locationOccludedOpacity: 0,
      maxWidth: "none",
      offset
    })
      .setLngLat([longitude, latitude])
      .setDOMContent(content)
      .addTo(this.map);
    this.card = card;
    const source = { point: POINT_SOURCE_ID, device: TRACKED_DEVICE_SOURCE_ID, me: CURRENT_LOCATION_SOURCE_ID }[kind];
    if (source) {
      this.unlabelledLayer = `${source}-label`;
      this.map.setFilter(this.unlabelledLayer, id ? ["!=", ["get", "id"], id] : false);
    }
    if (!this.map.isEasing() && !this.#fitsStage(card.getElement())) {
      this.map.easeTo({ center: [longitude, latitude], padding: this.padding, duration: 700, easing: easeInOutCubic });
    }
  }

  closeCard() {
    this.card?.remove();
    this.card = null;
    if (this.unlabelledLayer) this.map?.setFilter(this.unlabelledLayer, null);
    this.unlabelledLayer = null;
  }

  destroy() {
    cancelAnimationFrame(this.frame);
    clearTimeout(this.resumeTimer);
    document.removeEventListener("visibilitychange", this.visibilityHandler);
    this.closeCard();
    this.map?.remove();
    this.map = null;
    this.earthLayer = null;
  }

  #emit(type, detail) {
    this.dispatchEvent(new CustomEvent(type, { detail }));
  }

  /**
   * Waits with a time limit that only runs while the page is visible: background tabs get no animation
   * frames, so nothing can load there.
   */
  #untilVisible(promise, message, limitMs = 20_000) {
    return new Promise((resolve, reject) => {
      let timeout = null;
      const arm = () => {
        clearTimeout(timeout);
        timeout = document.hidden ? null : setTimeout(() => settle(reject, new Error(message)), limitMs);
      };
      const settle = (callback, value) => {
        clearTimeout(timeout);
        document.removeEventListener("visibilitychange", arm);
        callback(value);
      };
      document.addEventListener("visibilitychange", arm);
      arm();
      promise.then((value) => settle(resolve, value), (error) => settle(reject, error));
    });
  }

  /** Whether an element lies entirely in the area that no panel covers. */
  #fitsStage(element) {
    const box = element.getBoundingClientRect();
    const { left, right, top, bottom } = this.padding;
    const margin = 8;
    return (
      box.left >= left + margin &&
      box.top >= top + margin &&
      box.right <= globalThis.innerWidth - right - margin &&
      box.bottom <= globalThis.innerHeight - bottom - margin
    );
  }

  /** The whole globe, opened on the user's part of the world. */
  #homeView() {
    const container = document.getElementById(this.containerId);
    const longitude = getOpeningLongitude(getTimezoneLongitude(), this.solarPosition.longitude);
    return {
      center: [longitude, this.home.latitude],
      zoom: getGlobeFitZoom({
        width: container.clientWidth,
        height: container.clientHeight,
        padding: this.padding,
        latitude: this.home.latitude
      }),
      bearing: this.home.bearing,
      pitch: this.home.pitch
    };
  }

  /** The whole globe always has to fit, however little room the interface leaves it. */
  #minZoomFor(fitZoom) {
    return Math.min(this.configuredMinZoom, fitZoom - 0.4);
  }

  #flyTo(target) {
    if (!this.map) return;
    this.atHome = false;
    this.viewShift = null;
    const from = this.map.getCenter();
    const [longitude, latitude] = Array.isArray(target.center) ? target.center : [target.center.lng, target.center.lat];
    const degrees = Math.hypot(normalizeLongitude(longitude - from.lng), latitude - from.lat);
    this.map.flyTo({
      ...target,
      padding: this.padding,
      duration: getFlightDuration({ degrees, zoomChange: target.zoom - this.map.getZoom() }),
      curve: 1.3,
      easing: easeInOutCubic,
      essential: false
    });
  }

  /** Camera changes made by the frame loop, as opposed to by the user or by a flight. */
  #moveSelf(options) {
    this.selfMoving = true;
    try {
      this.map.jumpTo(options);
    } finally {
      this.selfMoving = false;
    }
  }

  /**
   * One loop drives everything that moves without the user: rotation and the glide when panels open.
   * Combining them into a single camera update per frame is what keeps them from interrupting each other.
   */
  #startLoop() {
    cancelAnimationFrame(this.frame);
    this.lastFrameTime = null;
    this.rotationRamp = 0;
    if (!this.map || document.hidden) return;

    const step = (time) => {
      if (!this.map) return;
      this.frame = requestAnimationFrame(step);
      const elapsedMs = this.lastFrameTime === null ? 0 : Math.min(MAX_FRAME_MS, time - this.lastFrameTime);
      this.lastFrameTime = time;

      if (this.userInteracting || this.dragState || this.map.isEasing() || this.map.isMoving()) {
        this.rotationRamp = 0;
        return;
      }
      const camera = {};

      const spinning = this.rotationEnabled && !this.rotationHeld && this.map.getZoom() < this.rotationMaxZoom;
      const rampChange = elapsedMs / 1000 / ROTATION_RAMP_SECONDS;
      this.rotationRamp = Math.min(1, Math.max(0, this.rotationRamp + (spinning ? rampChange : -2 * rampChange)));
      const degrees = getRotationStep({
        degreesPerSecond: this.rotationDegreesPerSecond,
        zoom: this.map.getZoom(),
        maxZoom: this.rotationMaxZoom,
        elapsedMs,
        rampProgress: this.rotationRamp
      });
      if (degrees > 0) {
        const center = this.map.getCenter();
        camera.center = [center.lng - degrees, center.lat];
      }

      if (this.viewShift) {
        const shift = this.viewShift;
        shift.from ??= { padding: { ...NO_PADDING, ...this.map.getPadding() }, zoom: this.map.getZoom() };
        camera.center ??= this.map.getCenter();
        shift.elapsed += elapsedMs;
        const progress = easeInOutCubic(Math.min(1, shift.elapsed / VIEW_SHIFT_MS));
        camera.padding = Object.fromEntries(
          Object.keys(NO_PADDING).map((side) => [side, mix(shift.from.padding[side], this.padding[side], progress)])
        );
        if (shift.zoom !== null) camera.zoom = mix(shift.from.zoom, shift.zoom, progress);
        if (progress >= 1) this.viewShift = null;
      }

      if (camera.center || camera.padding) this.#moveSelf(camera);
    };
    this.frame = requestAnimationFrame(step);
  }

  #installLayers() {
    // Above every fill and line of the base map, but beneath country borders and all labels.
    const layers = this.map.getStyle().layers;
    const firstSymbol = layers.find((layer) => layer.type === "symbol")?.id;
    this.map.addLayer(this.earthLayer, this.map.getLayer(FIRST_OVERLAY_LAYER_ID) ? FIRST_OVERLAY_LAYER_ID : firstSymbol);

    this.map.addSource(ACCURACY_SOURCE_ID, { type: "geojson", data: emptyFeatureCollection() });
    this.map.addSource(POINT_SOURCE_ID, { type: "geojson", data: emptyFeatureCollection() });
    this.map.addSource(TRACKED_DEVICE_SOURCE_ID, {
      type: "geojson",
      data: trackedDevicesToFeatureCollection(this.trackedDevices)
    });
    this.map.addSource(CURRENT_LOCATION_SOURCE_ID, {
      type: "geojson",
      data: currentLocationToFeatureCollection(this.currentLocation)
    });

    const accuracyColor = ["match", ["get", "kind"], "me", LOCATION_COLOR, DEVICE_COLOR];
    this.map.addLayer({
      id: "accuracy-fill",
      type: "fill",
      source: ACCURACY_SOURCE_ID,
      paint: { "fill-color": accuracyColor, "fill-opacity": 0.12 }
    });
    this.map.addLayer({
      id: "accuracy-line",
      type: "line",
      source: ACCURACY_SOURCE_ID,
      paint: { "line-color": accuracyColor, "line-opacity": 0.5, "line-width": 1 }
    });

    this.#addMarkerLayers(POINT_SOURCE_ID, { color: ["get", "color"], textColor: "#ffffff" });
    this.#addMarkerLayers(TRACKED_DEVICE_SOURCE_ID, { color: DEVICE_COLOR, textColor: "#d9f8e6", scale: 1.15 });
    this.#addMarkerLayers(CURRENT_LOCATION_SOURCE_ID, { color: LOCATION_COLOR, textColor: "#dceeff", scale: 1.15, labelMinZoom: 5 });
    this.#syncPoints();
    this.#syncAccuracy();
  }

  #addMarkerLayers(source, { color, textColor, scale = 1, labelMinZoom = 0 }) {
    const byZoom = (far, near) => ["interpolate", ["linear"], ["zoom"], 1.5, far * scale, 6, near * scale];
    this.map.addLayer({
      id: `${source}-halo`,
      type: "circle",
      source,
      paint: {
        "circle-color": color,
        "circle-radius": byZoom(11, 20),
        "circle-opacity": 0.32,
        "circle-blur": 0.9
      }
    });
    this.map.addLayer({
      id: `${source}-core`,
      type: "circle",
      source,
      paint: {
        "circle-color": color,
        "circle-radius": byZoom(4.5, 7),
        "circle-stroke-color": "#ffffff",
        "circle-stroke-width": byZoom(1.6, 2.4)
      }
    });
    this.map.addLayer({
      id: `${source}-label`,
      type: "symbol",
      source,
      minzoom: labelMinZoom,
      layout: {
        "text-field": ["get", "label"],
        "text-font": ["Noto Sans Bold"],
        "text-size": ["interpolate", ["linear"], ["zoom"], 1.5, 12, 6, 14],
        "text-variable-anchor": ["top", "bottom", "left", "right"],
        "text-radial-offset": 0.95,
        "text-justify": "auto",
        "text-max-width": 11,
        "text-padding": 4
      },
      paint: {
        "text-color": textColor,
        "text-halo-color": "rgba(9, 14, 20, 0.9)",
        "text-halo-width": 1.5,
        "text-halo-blur": 0.3
      }
    });
  }

  #bindInteractions() {
    this.map.on("click", (event) => {
      if (this.suppressNextMapClick) {
        this.suppressNextMapClick = false;
        return;
      }
      const feature = this.map.queryRenderedFeatures(event.point, { layers: INTERACTIVE_LAYER_IDS })[0];
      if (feature) {
        const id = feature.properties?.id;
        if (feature.source === POINT_SOURCE_ID) {
          this.#emit(event.originalEvent?.altKey ? "pointremove" : "select", { kind: "point", id });
        } else {
          this.#emit("select", { kind: feature.source === TRACKED_DEVICE_SOURCE_ID ? "device" : "me", id });
        }
        return;
      }
      // Clicks in space beside the globe still report the nearest edge of it; ignore those.
      if (this.map.transform.isPointOnMapSurface && !this.map.transform.isPointOnMapSurface(event.point)) {
        this.#emit("cardclose");
        return;
      }
      this.#emit("pick", {
        ...normalizeCoordinates({ latitude: event.lngLat.lat, longitude: event.lngLat.lng }),
        quick: Boolean(event.originalEvent?.shiftKey)
      });
    });

    const canvas = this.map.getCanvas();
    INTERACTIVE_LAYER_IDS.forEach((layerId) => {
      this.map.on("mouseenter", layerId, () => {
        if (!this.dragState) canvas.style.cursor = "pointer";
      });
      this.map.on("mouseleave", layerId, () => {
        if (!this.dragState) canvas.style.cursor = "";
      });
    });
    this.map.on("mousedown", POINT_CORE_LAYER_ID, (event) => this.#beginPointDrag(event));

    ["dragstart", "zoomstart", "pitchstart", "rotatestart"].forEach((eventName) => {
      this.map.on(eventName, (event) => {
        if (this.selfMoving) return;
        this.userInteracting = true;
        clearTimeout(this.resumeTimer);
        // Only gestures carry an original event; flights and buttons decide about `atHome` themselves.
        if (event.originalEvent) {
          this.atHome = false;
          this.viewShift = null;
        }
      });
    });

    this.map.on("move", () => this.#emit("camera"));
    this.map.on("moveend", () => {
      if (this.selfMoving) return;
      this.#updateLocalSky();
      // A gesture can cut a panel glide short; settle the padding it left behind.
      const padding = this.map.getPadding();
      if (Object.keys(NO_PADDING).some((side) => Math.abs((padding[side] ?? 0) - this.padding[side]) > 0.5)) {
        this.viewShift ??= { from: null, zoom: null, elapsed: 0 };
      }
      clearTimeout(this.resumeTimer);
      this.resumeTimer = setTimeout(() => {
        if (!this.dragState) this.userInteracting = false;
      }, ROTATION_RESUME_MS);
    });

    this.map.on("resize", () => {
      if (!this.atHome || this.map.isEasing()) return;
      const { zoom } = this.#homeView();
      this.map.setMinZoom(this.#minZoomFor(zoom));
      this.#moveSelf({ zoom });
    });
  }

  #beginPointDrag(event) {
    const pointId = event.features?.[0]?.properties?.id;
    if (event.originalEvent?.altKey || !this.points.some((point) => point.id === pointId)) return;

    event.preventDefault();
    this.userInteracting = true;
    clearTimeout(this.resumeTimer);
    this.dragState = { pointId, didMove: false };
    this.map.dragPan.disable();
    const canvas = this.map.getCanvas();
    canvas.style.cursor = "grabbing";

    const toCoordinates = ({ lngLat }) => normalizeCoordinates({ latitude: lngLat.lat, longitude: lngLat.lng });
    const onMove = (moveEvent) => {
      if (!this.dragState) return;
      if (!this.dragState.didMove) {
        this.dragState.didMove = true;
        this.#emit("cardclose");
      }
      const position = toCoordinates(moveEvent);
      this.#syncPoints(this.points.map((point) => (point.id === pointId ? { ...point, ...position } : point)));
    };
    const onUp = (upEvent) => {
      const didMove = this.dragState?.didMove;
      this.dragState = null;
      this.map?.off("mousemove", onMove);
      this.map?.dragPan.enable();
      canvas.style.cursor = "";
      this.userInteracting = false;
      if (!didMove) return;
      this.suppressNextMapClick = true;
      setTimeout(() => { this.suppressNextMapClick = false; }, 0);
      // The marker stays where it was dropped until the server has confirmed or refused the move.
      this.#emit("pointmove", { id: pointId, ...toCoordinates(upEvent) });
    };
    this.map.on("mousemove", onMove);
    this.map.once("mouseup", onUp);
  }

  #syncPoints(points = this.points) {
    const visible = this.draft?.replacesId ? points.filter((point) => point.id !== this.draft.replacesId) : points;
    this.map?.getSource(POINT_SOURCE_ID)?.setData(pointsToFeatureCollection(visible));
  }

  #syncAccuracy() {
    this.map?.getSource(ACCURACY_SOURCE_ID)?.setData(
      accuracyToFeatureCollection({ currentLocation: this.currentLocation, devices: this.trackedDevices })
    );
  }

  #updateLocalSky() {
    // The orbital atmosphere is drawn per pixel by the Earth layer. MapLibre's sky only shows above the
    // horizon of pitched close-ups, so it follows the Sun at the view centre.
    if (!this.map?.isStyleLoaded() && !this.map?.getLayer("points-core")) return;
    const center = this.map.getCenter();
    const daylight = smoothStep(-12, 6, getSolarElevation(this.solarPosition, center.lat, center.lng));
    const colors = {
      "sky-color": interpolateColor("#04070c", "#2f5f94", daylight),
      "horizon-color": interpolateColor("#101b29", "#6f9dbd", daylight),
      "fog-color": interpolateColor("#131c26", "#2c3d4e", daylight)
    };
    const key = Object.values(colors).join();
    if (this.skyKey === key) return;
    this.skyKey = key;
    this.map.setSky({
      ...colors,
      "sky-horizon-blend": 0.4,
      "horizon-fog-blend": 0.6,
      "fog-ground-blend": 0.7,
      "atmosphere-blend": 0
    });
  }
}
