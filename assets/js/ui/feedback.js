import { byId, el } from "./dom.js?v=0.6.0";

const DURATIONS = { info: 4_000, success: 4_000, error: 8_000 };
const ACTION_DURATION = 8_000;
const MAX_TOASTS = 3;
const ICONS = { success: "check", error: "alert" };

/** Short messages above the globe. An action such as Undo keeps its message up for longer. */
export function toast(message, { tone = "info", action = null } = {}) {
  const container = byId("toasts");
  // Repeating a message refreshes it instead of stacking copies.
  [...container.children].filter((node) => node.dataset.message === message).forEach((node) => node.remove());

  let timer = null;
  const dismiss = () => {
    clearTimeout(timer);
    if (!node.isConnected || "leaving" in node.dataset) return;
    node.dataset.leaving = "";
    const remove = () => node.remove();
    node.addEventListener("animationend", remove, { once: true });
    setTimeout(remove, 400);
  };
  const node = el(
    "div",
    { className: "toast", data: { tone, message }, role: tone === "error" ? "alert" : null, icon: ICONS[tone] },
    el("span", { text: message }),
    action && el("button", {
      type: "button",
      text: action.label,
      on: { click: () => { dismiss(); action.run(); } }
    })
  );
  const arm = () => {
    clearTimeout(timer);
    timer = setTimeout(dismiss, action ? ACTION_DURATION : DURATIONS[tone]);
  };
  // Nobody should have to race a message they are reading or about to act on.
  node.addEventListener("pointerenter", () => clearTimeout(timer));
  node.addEventListener("pointerleave", arm);
  node.addEventListener("focusin", () => clearTimeout(timer));
  node.addEventListener("focusout", arm);
  container.append(node);
  [...container.children].slice(0, -MAX_TOASTS).forEach((old) => old.remove());
  arm();
  return dismiss;
}

/** Asks before something that cannot be undone. Resolves to whether the user agreed. */
export function confirmAction({ title, text, accept }) {
  const dialog = byId("confirm-dialog");
  byId("confirm-title").textContent = title;
  byId("confirm-text").textContent = text;
  byId("confirm-accept").textContent = accept;
  dialog.returnValue = "cancel";
  dialog.showModal();
  return new Promise((resolve) => {
    dialog.addEventListener("close", () => resolve(dialog.returnValue === "confirm"), { once: true });
  });
}
