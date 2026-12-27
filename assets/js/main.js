import { ApiClient } from "./api/client.js?v=0.6.0";
import { LocationService } from "./location/service.js?v=0.6.0";
import { easeInOutCubic } from "./map/camera.js?v=0.6.0";
import { MapController } from "./map/controller.js?v=0.6.0";
import { DevicesStore, getDeviceRefreshDelay } from "./state/devices-store.js?v=0.6.0";
import { PointsStore } from "./state/points-store.js?v=0.6.0";
import { DaylightPanel, interpolateDate } from "./ui/daylight-panel.js?v=0.6.0";
import { DevicesPanel } from "./ui/devices-panel.js?v=0.6.0";
import { byId, whileBusy } from "./ui/dom.js?v=0.6.0";
import { confirmAction, toast } from "./ui/feedback.js?v=0.6.0";
import { hydrateIcons, setIcon } from "./ui/icons.js?v=0.6.0";
import { createPlaceCard, describeDaylight, registerPlaceAction } from "./ui/place-card.js?v=0.6.0";
import { PlacesPanel } from "./ui/places-panel.js?v=0.6.0";
import { Shell } from "./ui/shell.js?v=0.6.0";
import { formatDistance, formatLatLng, formatRelativeTime } from "./utils/formatters.js?v=0.6.0";

const ZOOM_STEP = 0.9;
const TIME_JUMP_MS = 1_100;
// "Play the day" runs a full day in this many seconds.
const DAY_PLAYBACK_SECONDS = 24;
const CLOCK_REFRESH_MS = 1_000;
const RELEASE_REFRESH_MS = 60_000;
const CREDITS_MS = 6_000;

hydrateIcons();
// Remove credentials saved by older versions; sessions now use an HttpOnly cookie.
try { globalThis.sessionStorage?.removeItem("earth-globe-tracking-token"); } catch { /* Storage can be blocked. */ }

const apiClient = new ApiClient();
const locationService = new LocationService();
const pointsStore = new PointsStore(apiClient);
const devicesStore = new DevicesStore(apiClient);
const shell = new Shell();
const map = new MapController({ containerId: "map" });

let config = null;
let points = [];
let devices = [];
let latestApkVersion = null;
let currentLocation = null;
let unlocked = false;
// Bumped whenever access changes, so responses that belong to an earlier session are dropped.
let accessGeneration = 0;
let deviceRefreshTimer = null;
/** The place whose card is open: { kind: "draft" | "point" | "device" | "me", id?, latitude?, longitude? } */
let selection = null;
/** The place being written: { id: string | null }, or null while the list is showing. */
let editing = null;
/** A spot chosen while locked; the editor opens on it after unlocking. */
let pendingDraft = null;

const sun = { live: true, date: new Date(), playing: false, frame: null };

// ---------------------------------------------------------------------------------------------------------
// Panels

const placesPanel = new PlacesPanel({
  onNew: () => startEditor({ latitude: null, longitude: null }),
  onShow: (id) => {
    const point = findPoint(id);
    if (!point) return;
    closeSheet();
    map.focusPoint(point);
    select({ kind: "point", id });
  },
  onEdit: (id) => editPoint(id),
  onRemove: (id) => removePoint(id),
  onRemoveAll: removeAllPoints,
  onFrame: () => {
    closeSheet();
    select(null);
    map.framePoints();
  },
  onDraftChange: (draft) => showDraft(draft),
  onSubmit: savePlace,
  onCancel: () => stopEditor()
});

const devicesPanel = new DevicesPanel({
  onPair: () => shell.showView("devices", "pairing"),
  onPairingClose: closePairing,
  onCreateCode: createPairingCode,
  onCopyCode: copyPairingCode,
  onRequest: requestDeviceLocation,
  onShow: showDevice,
  onRemove: removeDevice
});

const daylightPanel = new DaylightPanel({
  onScrub: (date) => {
    stopSunAnimation();
    setSun(date, { live: false });
  },
  onJump: (date) => glideSunTo(date, { live: false }),
  onTogglePlay: togglePlayback,
  onNow: () => glideSunTo(new Date(), { live: true }),
  onOpen: () => shell.open("daylight")
});

registerPlaceAction({
  label: "Save place",
  icon: "pin",
  primary: true,
  when: (place) => place.kind === "draft" && unlocked,
  run: (place) => startEditor(place)
});
registerPlaceAction({
  label: "Unlock to save",
  icon: "lock",
  primary: true,
  when: (place) => place.kind === "draft" && !unlocked,
  run: (place) => {
    pendingDraft = { latitude: place.latitude, longitude: place.longitude };
    shell.open("places");
    byId("control-key").focus({ preventScroll: true });
  }
});
registerPlaceAction({
  label: "Edit",
  icon: "edit",
  when: (place) => place.kind === "point",
  run: (place) => editPoint(place.id)
});
registerPlaceAction({
  label: "Locate now",
  icon: "target",
  when: (place) => place.kind === "device",
  run: (place) => requestDeviceLocation(place.id)
});
registerPlaceAction({
  label: "Zoom in",
  icon: "plus",
  when: () => (map.map?.getZoom() ?? 0) < 11,
  run: (place) => map.focusPoint(place)
});
registerPlaceAction({
  label: "Remove",
  icon: "trash",
  iconOnly: true,
  when: (place) => place.kind === "point",
  run: (place) => removePoint(place.id)
});

pointsStore.subscribe((next) => {
  points = next;
  placesPanel.setPoints(points);
  map.setPoints(points);
  if (selection?.kind === "point") select(findPoint(selection.id) ? selection : null);
});

devicesStore.subscribe((next) => {
  devices = next;
  devicesPanel.render(devices, latestApkVersion);
  map.setTrackedDevices(devices);
  if (selection?.kind === "device" && !findDevice(selection.id)) select(null);
});

// ---------------------------------------------------------------------------------------------------------
// Page controls

shell.addEventListener("layout", () => map.setPadding(shell.getPadding()));
shell.addEventListener("toolchange", ({ detail }) => {
  if (detail.tool !== "places" && editing) stopEditor();
  if (detail.tool === "devices") refreshApkVersion();
  else closePairing();
  if (detail.tool === "daylight") refreshSunPanel();
  if (detail.tool && shell.isSheet && selection) select(null);
});

byId("zoom-in").addEventListener("click", () => map.zoomBy(ZOOM_STEP));
byId("zoom-out").addEventListener("click", () => map.zoomBy(-ZOOM_STEP));
byId("compass").addEventListener("click", () => map.resetNorth());
byId("reset-view").addEventListener("click", () => {
  select(null);
  map.resetView();
});
byId("locate-me").addEventListener("click", (event) => whileBusy(event.currentTarget, showMyLocation));
byId("toggle-rotation").addEventListener("click", () => {
  map.setRotationEnabled(!map.rotationEnabled);
  syncRotationButton();
});
byId("open-help").addEventListener("click", () => byId("help-dialog").showModal());
byId("lock-workspace").addEventListener("click", lockWorkspace);
byId("retry-map").addEventListener("click", () => globalThis.location.reload());
byId("unlock-form").addEventListener("submit", (event) => {
  event.preventDefault();
  whileBusy(byId("unlock-button"), () => unlockWorkspace(byId("control-key").value));
});

document.addEventListener("keydown", (event) => {
  if (event.key !== "Escape" || event.defaultPrevented || document.querySelector("dialog[open]")) return;
  if (selection) select(null);
  else if (editing) stopEditor();
  else shell.close();
});
document.addEventListener("visibilitychange", () => {
  if (!document.hidden && sun.live) setSun(new Date(), { live: true });
  if (!document.hidden) refreshApkVersion();
  if (unlocked) scheduleDeviceRefresh(document.hidden ? null : 0);
});

// ---------------------------------------------------------------------------------------------------------
// Globe events

map.addEventListener("pick", ({ detail }) => {
  const { latitude, longitude, quick } = detail;
  if (editing) {
    placesPanel.setPosition({ latitude, longitude });
    showDraft(placesPanel.getDraft());
    return;
  }
  if (quick && unlocked) {
    quickAdd({ latitude, longitude });
    return;
  }
  select({ kind: "draft", latitude, longitude });
});
map.addEventListener("select", ({ detail }) => {
  // While a place is being written, a stray click on a marker must not throw the changes away.
  if (!editing) select(detail);
});
map.addEventListener("cardclose", () => select(null));
map.addEventListener("pointmove", ({ detail }) => movePoint(detail));
map.addEventListener("pointremove", ({ detail }) => removePoint(detail.id));

let cameraFrame = null;
map.addEventListener("camera", () => {
  cameraFrame ??= requestAnimationFrame(() => {
    cameraFrame = null;
    if (!map.map) return;
    const compass = byId("compass");
    compass.style.setProperty("--bearing", `${-map.map.getBearing()}deg`);
    if (shell.activeTool === "daylight") daylightPanel.paintTrack(map.getViewCentre());
  });
});

// ---------------------------------------------------------------------------------------------------------
// Start

bootstrap().catch((error) => {
  console.error(error);
  showMapError(error);
});

async function bootstrap() {
  shell.setLocked(true);
  if (!shell.isSheet) shell.open("places");
  bindLocationUpdates();
  setSun(new Date(), { live: true });
  setInterval(() => {
    if (sun.live && !document.hidden) setSun(new Date(), { live: true });
  }, CLOCK_REFRESH_MS);

  const session = restoreSession();
  config = await apiClient.getConfig();
  document.title = config.app_title;

  const { baseMapAvailable } = await map.mount(config, { padding: shell.getPadding() });
  map.setPoints(points);
  syncRotationButton();
  // Two frames, so the first complete picture of the globe is on screen before the curtain lifts.
  requestAnimationFrame(() => requestAnimationFrame(() => {
    map.reveal();
    document.body.dataset.stage = "ready";
    // On a phone the open credits take up a good part of the view; they stay one tap away.
    if (shell.isSheet) {
      setTimeout(() => document.querySelector(".maplibregl-ctrl-attrib")?.classList.remove("maplibregl-compact-show"), CREDITS_MS);
    }
    if (!baseMapAvailable) {
      toast("Street details are unavailable right now. The globe still works.", { tone: "error" });
    }
  }));
  await session;
}

function showMapError(error) {
  document.body.dataset.stage = "failed";
  byId("map-error-text").textContent = error.message || "Something went wrong while loading.";
  byId("map-error").hidden = false;
}

function syncRotationButton() {
  const button = byId("toggle-rotation");
  setIcon(button, map.rotationEnabled ? "pause" : "play");
  button.setAttribute("aria-pressed", String(map.rotationEnabled));
  button.dataset.tip = map.rotationEnabled ? "Pause rotation" : "Rotate the globe";
}

// ---------------------------------------------------------------------------------------------------------
// Workspace access

const accessChannel = typeof BroadcastChannel === "function" ? new BroadcastChannel("earth-workspace-access") : null;
accessChannel?.addEventListener("message", () => {
  if (!unlocked) return;
  clearWorkspace();
  toast("Workspace locked from another tab.");
});
apiClient.addEventListener("unauthorized", () => {
  const wasUnlocked = unlocked;
  clearWorkspace();
  if (wasUnlocked) toast("Your session ended. Unlock the workspace to continue.", { tone: "error" });
});

async function restoreSession() {
  try {
    await apiClient.getSession();
    await loadWorkspace();
  } catch (error) {
    if (error.status !== 401) toast(error.message, { tone: "error" });
  }
}

async function unlockWorkspace(controlKey) {
  const errorNode = byId("gate-error");
  errorNode.hidden = true;
  try {
    await apiClient.unlock(controlKey.trim());
    byId("control-key").value = "";
    await loadWorkspace();
  } catch (error) {
    byId("control-key").value = "";
    errorNode.textContent = error.status === 401 ? "That key is not right. Check it and try again." : error.message;
    errorNode.hidden = false;
    byId("control-key").focus();
    return;
  }
  if (unlocked && pendingDraft) {
    startEditor(pendingDraft);
    pendingDraft = null;
  }
}

async function loadWorkspace() {
  const generation = ++accessGeneration;
  await Promise.all([devicesStore.load(), pointsStore.load()]);
  if (generation !== accessGeneration) return;
  unlocked = true;
  shell.setLocked(false);
  devicesPanel.setConnected(true);
  if (selection) select(selection);
  scheduleDeviceRefresh();
}

/** Forgets everything private: data, forms, the user's position, and where the camera was looking. */
function clearWorkspace() {
  accessGeneration += 1;
  unlocked = false;
  pendingDraft = null;
  clearTimeout(deviceRefreshTimer);
  apiClient.cancelPending();
  stopEditor();
  select(null);
  closePairing();
  placesPanel.clearSearch();
  byId("control-key").value = "";
  devicesStore.clear();
  pointsStore.reset();
  locationService.stopTracking();
  currentLocation = null;
  map.setCurrentLocation(null);
  map.resetView({ animate: false });
  shell.setLocked(true);
}

async function lockWorkspace() {
  clearWorkspace();
  try {
    await apiClient.lock();
    accessChannel?.postMessage("locked");
    toast("Workspace locked.");
  } catch {
    toast("Your data is hidden, but the server could not end the session.", {
      tone: "error",
      action: { label: "Try again", run: lockWorkspace }
    });
  }
}

// ---------------------------------------------------------------------------------------------------------
// Selecting and describing places

function findPoint(id) {
  return points.find((point) => point.id === id) ?? null;
}

function findDevice(id) {
  return devices.find((device) => device.id === id) ?? null;
}

/** On phones the sheet covers the globe, so it steps aside when something is shown there. */
function closeSheet() {
  if (shell.isSheet) shell.close();
}

function select(next) {
  selection = next;
  placesPanel.setActive(next?.kind === "point" ? next.id : null);
  const place = next && resolvePlace(next);
  if (!place) {
    selection = null;
    map.closeCard();
    if (!editing) map.setDraft(null);
    syncRotationHold();
    return;
  }
  if (!editing) {
    map.setDraft(place.kind === "draft" ? { ...place, color: config.default_point_color } : null);
  }
  map.showCard(place, createPlaceCard(place, { onClose: () => select(null) }));
  syncRotationHold();
}

function resolvePlace({ kind, id, latitude, longitude }) {
  const describe = (place) => {
    const daylight = describeDaylight(map.getSolarElevationAt(place));
    const position = { icon: null, text: formatLatLng(place.latitude, place.longitude) };
    return { ...place, lines: [position, ...(place.lines ?? []), daylight] };
  };
  if (kind === "draft") return describe({ kind, title: "Selected spot", latitude, longitude });
  if (kind === "point") {
    const point = findPoint(id);
    return point && describe({ kind, id, title: point.label, color: point.color, latitude: point.latitude, longitude: point.longitude });
  }
  const isDevice = kind === "device";
  const device = isDevice ? findDevice(id) : null;
  const fix = isDevice ? device?.latest_location : currentLocation;
  return fix && describe({
    kind,
    id,
    title: device?.name ?? "You are here",
    latitude: fix.latitude,
    longitude: fix.longitude,
    lines: [{ text: `Within ${formatDistance(fix.accuracy)}, ${formatRelativeTime(fix.captured_at ?? fix.timestamp)}` }]
  });
}

function syncRotationHold() {
  map.setRotationHeld(Boolean(selection || editing));
}

// ---------------------------------------------------------------------------------------------------------
// Places

function startEditor({ latitude, longitude }) {
  select(null);
  editing = { id: null };
  shell.open("places");
  shell.showView("places", "editor");
  placesPanel.openEditor({ latitude, longitude, color: config?.default_point_color }, { focus: !shell.isSheet });
  showDraft(placesPanel.getDraft());
  syncRotationHold();
}

function editPoint(id) {
  const point = findPoint(id);
  if (!point) return;
  select(null);
  editing = { id };
  shell.open("places");
  shell.showView("places", "editor");
  // On phones, focusing would raise the keyboard over the globe.
  placesPanel.openEditor(point, { focus: !shell.isSheet });
  showDraft(point);
  map.focusPoint(point);
  syncRotationHold();
}

function stopEditor() {
  if (!editing) return;
  editing = null;
  map.setDraft(null);
  shell.showView("places", "list");
  syncRotationHold();
}

function showDraft({ latitude, longitude, color }) {
  const placed = Number.isFinite(latitude) && Math.abs(latitude) <= 90 && Number.isFinite(longitude) && Math.abs(longitude) <= 180;
  map.setDraft(placed ? { latitude, longitude, color, replacesId: editing?.id ?? null } : null);
}

async function savePlace(draft) {
  const { id } = editing;
  const saved = id ? await pointsStore.update(id, draft) : await pointsStore.add(draft);
  if (!saved || !unlocked) return;
  stopEditor();
  closeSheet();
  select({ kind: "point", id: saved.id });
  toast(id ? "Changes saved." : `${saved.label} saved.`, { tone: "success" });
}

async function quickAdd({ latitude, longitude }) {
  try {
    const point = await pointsStore.add({
      label: `Place ${points.length + 1}`,
      latitude,
      longitude,
      color: config.default_point_color
    });
    if (!point || !unlocked) return;
    toast(`${point.label} saved.`, { tone: "success", action: { label: "Rename", run: () => editPoint(point.id) } });
  } catch (error) {
    toast(error.message || "This place could not be saved.", { tone: "error" });
  }
}

const toPayload = ({ label, latitude, longitude, color }) => ({ label, latitude, longitude, color });

async function movePoint({ id, latitude, longitude }) {
  const before = findPoint(id);
  if (!before) return;
  const moveTo = async (payload) => {
    try {
      return await pointsStore.update(id, payload);
    } catch (error) {
      // Put the marker back where the server still has it.
      map.setPoints(points);
      toast(error.message || "This place could not be moved.", { tone: "error" });
      return null;
    }
  };
  const moved = await moveTo(toPayload({ ...before, latitude, longitude }));
  if (!moved || !unlocked) return;
  toast(`${moved.label} moved.`, { tone: "success", action: { label: "Undo", run: () => moveTo(toPayload(before)) } });
}

async function removePoint(id) {
  try {
    const removed = await pointsStore.remove(id);
    if (!removed || !unlocked) return;
    if (editing?.id === id) stopEditor();
    toast(`${removed.label} removed.`, {
      action: { label: "Undo", run: () => restorePoints([removed]) }
    });
  } catch (error) {
    toast(error.message || "This place could not be removed.", { tone: "error" });
  }
}

async function removeAllPoints() {
  const confirmed = await confirmAction({
    title: `Remove all ${points.length} places?`,
    text: "They will disappear from the globe and from the server.",
    accept: "Remove all"
  });
  if (!confirmed) return;
  const before = points;
  try {
    const result = await pointsStore.clear();
    if (!result || !unlocked) return;
    toast(`${result.removed_count} places removed.`, { action: { label: "Undo", run: () => restorePoints(before) } });
  } catch (error) {
    toast(error.message || "The places could not be removed.", { tone: "error" });
  }
}

async function restorePoints(removed) {
  if (!unlocked) return;
  try {
    for (const point of removed) await pointsStore.add(toPayload(point));
  } catch (error) {
    toast(error.message || "Not everything could be restored.", { tone: "error" });
  }
}

// ---------------------------------------------------------------------------------------------------------
// The user's own location

function bindLocationUpdates() {
  const button = byId("locate-me");
  const problem = !locationService.isSupported()
    ? "This browser cannot share a location"
    : !locationService.isSecureContext() ? "Location needs HTTPS or localhost" : null;
  if (problem) {
    button.disabled = true;
    button.dataset.tip = problem;
  }
  locationService.addEventListener("locationchange", ({ detail }) => {
    currentLocation = detail;
    map.setCurrentLocation(detail);
  });
}

async function showMyLocation() {
  const generation = accessGeneration;
  try {
    const location = await locationService.ensureTracking();
    if (generation !== accessGeneration) return;
    currentLocation = location;
    map.setCurrentLocation(location);
    closeSheet();
    map.focusLocation(location);
    select({ kind: "me" });
  } catch (error) {
    if (generation === accessGeneration) toast(error.message, { tone: "error" });
  }
}

// ---------------------------------------------------------------------------------------------------------
// Devices

async function refreshApkVersion() {
  if (shell.activeTool !== "devices" || document.hidden) return;
  latestApkVersion = await apiClient.getLatestApkVersion().catch(() => null);
  devicesPanel.render(devices, latestApkVersion);
}

setInterval(refreshApkVersion, RELEASE_REFRESH_MS);

function scheduleDeviceRefresh(delay = null) {
  clearTimeout(deviceRefreshTimer);
  if (!unlocked) return;
  const hasActiveRequest = () => devices.some((device) => device.active_request);
  const generation = accessGeneration;
  deviceRefreshTimer = setTimeout(async () => {
    const waiting = devices.filter((device) => device.active_request);
    try {
      await devicesStore.load();
      if (generation !== accessGeneration) return;
      devicesPanel.setConnected(true);
      waiting.forEach((before) => announceResult(before));
      scheduleDeviceRefresh();
    } catch (error) {
      // An expired session is handled by the client's "unauthorized" event.
      if (generation !== accessGeneration || error.status === 401) return;
      devicesPanel.setConnected(false);
      scheduleDeviceRefresh(
        getDeviceRefreshDelay({ hidden: document.hidden, hasActiveRequest: hasActiveRequest(), retrying: true })
      );
    }
  }, delay ?? getDeviceRefreshDelay({ hidden: document.hidden, hasActiveRequest: hasActiveRequest() }));
}

function announceResult(before) {
  const device = findDevice(before.id);
  if (!device || device.active_request) return;
  if (device.latest_request?.status === "succeeded") {
    toast(`${device.name} found.`, { tone: "success", action: { label: "Show", run: () => showDevice(device.id) } });
  } else {
    toast(device.latest_request?.error || `${device.name} could not be located.`, { tone: "error" });
  }
}

async function requestDeviceLocation(id) {
  const device = findDevice(id);
  if (!device) return;
  try {
    await devicesStore.requestLocation(id);
    toast(`Asking ${device.name} for its location.`);
    scheduleDeviceRefresh();
  } catch (error) {
    toast(error.message || `${device.name} could not be asked for its location.`, { tone: "error" });
  }
}

function showDevice(id) {
  const location = findDevice(id)?.latest_location;
  if (!location) return;
  closeSheet();
  map.focusLocation(location);
  select({ kind: "device", id });
}

async function removeDevice(id) {
  const device = findDevice(id);
  if (!device) return;
  const confirmed = await confirmAction({
    title: `Unpair ${device.name}?`,
    text: "Its location history will be deleted. To use it again, you will have to pair it again.",
    accept: "Unpair"
  });
  if (!confirmed) return;
  try {
    await devicesStore.remove(id);
    toast(`${device.name} unpaired.`);
  } catch (error) {
    toast(error.message || `${device.name} could not be unpaired.`, { tone: "error" });
  }
}

function closePairing() {
  devicesPanel.resetPairing();
  shell.showView("devices", "list");
}

async function createPairingCode(name) {
  try {
    devicesPanel.showPairingCode(await apiClient.createPairingCode(name));
  } catch (error) {
    toast(error.message || "The pairing code could not be created.", { tone: "error" });
  }
}

async function copyPairingCode(code) {
  try {
    await navigator.clipboard.writeText(code);
    toast("Pairing code copied.", { tone: "success" });
  } catch {
    toast("Copying is blocked here. Select the code and copy it by hand.", { tone: "error" });
  }
}

// ---------------------------------------------------------------------------------------------------------
// The Sun

function setSun(date, { live }) {
  sun.date = date;
  sun.live = live;
  sun.position = map.setSolarDate(date, { live });
  refreshSunPanel();
}

function refreshSunPanel() {
  daylightPanel.update(sun);
  const centre = map.getViewCentre();
  if (shell.activeTool === "daylight" && centre) daylightPanel.paintTrack(centre);
}

function stopSunAnimation() {
  cancelAnimationFrame(sun.frame);
  sun.playing = false;
}

function glideSunTo(date, { live }) {
  stopSunAnimation();
  const from = sun.date;
  if (map.reducedMotion) {
    setSun(date, { live });
    return;
  }
  let start = null;
  const step = (time) => {
    start ??= time;
    const progress = Math.min(1, (time - start) / TIME_JUMP_MS);
    if (progress < 1) {
      setSun(interpolateDate(from, date, easeInOutCubic(progress)), { live: false });
      sun.frame = requestAnimationFrame(step);
    } else {
      setSun(live ? new Date() : date, { live });
    }
  };
  sun.frame = requestAnimationFrame(step);
}

function togglePlayback() {
  if (sun.playing) {
    stopSunAnimation();
    refreshSunPanel();
    return;
  }
  stopSunAnimation();
  sun.playing = true;
  let previous = null;
  const step = (time) => {
    const elapsed = previous === null ? 0 : Math.min(100, time - previous);
    previous = time;
    setSun(new Date(sun.date.getTime() + (elapsed / 1000) * (86_400_000 / DAY_PLAYBACK_SECONDS)), { live: false });
    sun.frame = requestAnimationFrame(step);
  };
  sun.frame = requestAnimationFrame(step);
}

globalThis.addEventListener("pagehide", (event) => {
  if (event.persisted) return;
  locationService.stopTracking();
  map.destroy();
});
