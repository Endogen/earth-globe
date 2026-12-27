import { formatDistance, formatRelativeTime, formatTimestamp } from "../utils/formatters.js?v=0.6.0";
import { byId, el, setText, syncList, whileBusy } from "./dom.js?v=0.6.0";

const ONLINE_WINDOW_MS = 45_000;
const APP_VERSION = /^\d{1,9}\.\d{1,9}\.\d{1,9}$/;

export function isAppOutdated(installed, latest) {
  return APP_VERSION.test(installed) && APP_VERSION.test(latest)
    && installed.localeCompare(latest, "en", { numeric: true }) < 0;
}

function updateAppVersion(card, installed, latest) {
  const label = APP_VERSION.test(installed) ? `Earth Tracker v${installed}` : "App version unknown";
  setText(card.querySelector(".device__version"), label);
  const update = card.querySelector(".device__update");
  update.hidden = !isAppOutdated(installed, latest);
  if (!update.hidden) setText(update, `Update to v${latest}`);
}

export function getDevicePresence(device, now = Date.now()) {
  if (device.active_request) {
    const labels = {
      pending: "Request queued",
      delivered: "Request delivered",
      locating: "Getting GPS fix"
    };
    return {
      state: "waiting",
      label: labels[device.active_request.status] ?? "Location requested"
    };
  }
  const lastSeen = device.last_seen_at ? new Date(device.last_seen_at).getTime() : 0;
  return now - lastSeen <= ONLINE_WINDOW_MS
    ? { state: "online", label: "Connected" }
    : { state: "offline", label: "Offline" };
}

function describeLocation(device) {
  const location = device.latest_location;
  if (!location) return "No location received yet";
  const cached = location.source === "cached" ? ", from its last known position" : "";
  return `Located ${formatRelativeTime(location.captured_at)}, within ${formatDistance(location.accuracy)}${cached}`;
}

/** Paired phones and the steps to pair another one. */
export class DevicesPanel {
  constructor({ onPair, onPairingClose, onCreateCode, onCopyCode, onRequest, onShow, onRemove }) {
    this.handlers = { onRequest, onShow, onRemove };
    byId("pair-device").addEventListener("click", onPair);
    byId("pairing-back").addEventListener("click", onPairingClose);
    byId("pair-device-form").addEventListener("submit", (event) => {
      event.preventDefault();
      whileBusy(byId("create-pairing-code"), () => onCreateCode(byId("pair-device-name").value.trim()));
    });
    byId("copy-pairing-code").addEventListener("click", () => onCopyCode(byId("pairing-code").value));
  }

  render(devices, latestVersion) {
    setText(byId("apk-download-label"), latestVersion ? `Download app v${latestVersion}` : "Download app");
    setText(byId("devices-count"), devices.length ? String(devices.length) : "");
    const empty = byId("devices-empty");
    empty.hidden = devices.length > 0;
    if (devices.length === 0) {
      empty.replaceChildren(
        el("h3", { text: "No phones paired" }),
        el("p", { text: "Pair your Android phone to see where it is, only when you ask." })
      );
    }
    syncList(byId("devices-list"), devices, {
      key: (device) => device.id,
      create: (device) => this.#createCard(device.id),
      update: (card, device) => this.#updateCard(card, device, latestVersion)
    });
  }

  setConnected(connected) {
    byId("connection-warning").hidden = connected;
  }

  showPairingCode(pairing) {
    byId("pairing-code").value = pairing.code;
    byId("pairing-code-expiry").textContent = `Works once, until ${formatTimestamp(pairing.expires_at)}.`;
    byId("pairing-code-step").hidden = false;
    byId("pairing-code-step").scrollIntoView({ block: "nearest", behavior: "smooth" });
  }

  resetPairing() {
    byId("pairing-code-step").hidden = true;
    byId("pairing-code").value = "";
    byId("pairing-code-expiry").textContent = "";
    byId("pair-device-name").value = "";
  }

  #createCard(id) {
    const action = (name, handler, options) => {
      const button = el("button", { type: "button", className: "button", data: { action: name }, ...options });
      button.addEventListener("click", () => whileBusy(button, () => handler(id)));
      return button;
    };
    return el(
      "li",
      { className: "device" },
      el("div", { className: "device__head" }, el("strong"), el("span", { className: "presence" })),
      el(
        "p",
        { className: "device__app" },
        el("span", { className: "device__version", title: "Last reported app version" }),
        el("a", { className: "device__update", href: byId("apk-download").href })
      ),
      el("p", { className: "device__location" }),
      el("p", { className: "device__failure" }),
      el(
        "div",
        { className: "device__actions" },
        action("locate", this.handlers.onRequest, { icon: "target", text: "Locate now" }),
        action("show", this.handlers.onShow, { text: "Show" }),
        action("remove", this.handlers.onRemove, { className: "icon-button icon-button--danger", icon: "trash", "data-tip": "Unpair" })
      )
    );
  }

  #updateCard(card, device, latestVersion) {
    const presence = getDevicePresence(device);
    const failure = device.active_request ? null : device.latest_request?.error;
    setText(card.querySelector("strong"), device.name);
    const badge = card.querySelector(".presence");
    badge.dataset.state = presence.state;
    setText(badge, presence.label);
    badge.title = device.last_seen_at ? `Last connected ${formatRelativeTime(device.last_seen_at)}` : "Never connected";
    card.title = device.platform_version;
    updateAppVersion(card, device.app_version, latestVersion);
    setText(card.querySelector(".device__location"), describeLocation(device));
    const failureNode = card.querySelector(".device__failure");
    failureNode.hidden = !failure;
    setText(failureNode, failure ?? "");
    card.querySelector("[data-action=locate]").disabled = Boolean(device.active_request);
    card.querySelector("[data-action=show]").disabled = !device.latest_location;
    card.querySelector("[data-action=remove]").setAttribute("aria-label", `Unpair ${device.name}`);
  }
}
