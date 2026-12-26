import { byId, el } from "./dom.js?v=0.6.0";
import { setIcon } from "./icons.js?v=0.6.0";

const SHEET_QUERY = "(max-width: 760px)";
const EDGE = 16;
const SHEET_CLOSE_DISTANCE = 90;

/**
 * The frame around the globe: tool navigation, the panel (a bottom sheet on phones), and the workspace lock.
 * Tools are the `.tool` sections of the page; none of them is known here by name.
 *
 * Emits `toolchange` { tool } and `layout` whenever the area covered by the interface changes.
 */
export class Shell extends EventTarget {
  constructor() {
    super();
    this.panel = byId("panel");
    this.gate = byId("gate");
    this.sheet = globalThis.matchMedia(SHEET_QUERY);
    this.locked = true;
    this.activeTool = null;
    this.tools = new Map();
    this.panel.querySelectorAll(".tool").forEach((section) => this.#register(section));

    byId("panel-grip").addEventListener("pointerdown", (event) => this.#dragSheet(event));
    this.sheet.addEventListener("change", () => this.#announceLayout());
    globalThis.addEventListener("resize", () => this.#announceLayout());
    // The sheet's height follows its content, so the globe has to follow the sheet.
    new ResizeObserver(() => { if (this.sheet.matches) this.#announceLayout(); }).observe(this.panel);
  }

  get isSheet() {
    return this.sheet.matches;
  }

  open(name) {
    const tool = this.tools.get(name);
    if (!tool || this.activeTool === name) return;
    this.activeTool = name;
    this.tools.forEach(({ section, button }, id) => {
      section.hidden = id !== name;
      button.setAttribute("aria-expanded", String(id === name));
    });
    this.panel.dataset.open = "";
    this.panel.inert = false;
    this.#syncGate();
    this.#announceLayout();
    this.dispatchEvent(new CustomEvent("toolchange", { detail: { tool: name } }));
  }

  close() {
    if (!this.activeTool) return;
    const { button } = this.tools.get(this.activeTool);
    const hadFocus = this.panel.contains(document.activeElement);
    button.setAttribute("aria-expanded", "false");
    this.activeTool = null;
    delete this.panel.dataset.open;
    this.panel.inert = true;
    if (hadFocus) button.focus();
    this.#announceLayout();
    this.dispatchEvent(new CustomEvent("toolchange", { detail: { tool: null } }));
  }

  /** Switches between a tool's views, such as a list and its editor. */
  showView(name, view) {
    const { section } = this.tools.get(name);
    section.querySelectorAll("[data-view]").forEach((body) => { body.hidden = body.dataset.view !== view; });
  }

  setLocked(locked) {
    this.locked = locked;
    byId("lock-workspace").hidden = locked;
    this.#syncGate();
  }

  /** Space the interface covers on each side of the globe. */
  getPadding() {
    if (this.sheet.matches) {
      const railHeight = byId("rail").offsetHeight;
      const sheetHeight = this.activeTool ? Math.min(this.panel.offsetHeight, globalThis.innerHeight * 0.62) : 0;
      return { top: 56, right: 0, bottom: railHeight + sheetHeight, left: 0 };
    }
    const railWidth = byId("rail").offsetWidth;
    return { top: 0, right: 0, bottom: 0, left: railWidth + EDGE + (this.activeTool ? this.panel.offsetWidth + EDGE : 0) };
  }

  #register(section) {
    const { tool: name, label, icon } = section.dataset;
    section.id ||= `tool-${name}`;
    section.setAttribute("aria-label", label);
    const button = el(
      "button",
      {
        type: "button",
        className: "rail__button",
        "aria-controls": section.id,
        "aria-expanded": "false",
        on: { click: () => (this.activeTool === name ? this.close() : this.open(name)) }
      },
      el("span", { text: label })
    );
    setIcon(button, icon);
    byId("rail-tools").append(button);
    section.querySelector(".tool__header").append(
      el("button", {
        type: "button",
        className: "icon-button",
        icon: "close",
        "aria-label": `Close ${label}`,
        on: { click: () => this.close() }
      })
    );
    this.tools.set(name, { section, button, isPrivate: "private" in section.dataset });
  }

  #syncGate() {
    const tool = this.tools.get(this.activeTool);
    const gated = this.locked && Boolean(tool?.isPrivate);
    this.gate.hidden = !gated;
    this.panel.toggleAttribute("data-gated", gated);
  }

  #announceLayout() {
    const { left, bottom } = this.getPadding();
    document.documentElement.style.setProperty("--stage-left", `${left}px`);
    document.documentElement.style.setProperty("--stage-bottom", `${bottom}px`);
    this.dispatchEvent(new CustomEvent("layout"));
  }

  #dragSheet(event) {
    if (!this.sheet.matches) return;
    const grip = event.currentTarget;
    const startY = event.clientY;
    grip.setPointerCapture(event.pointerId);
    this.panel.dataset.dragging = "";
    const distance = (moveEvent) => Math.max(0, moveEvent.clientY - startY);
    const onMove = (moveEvent) => this.panel.style.setProperty("--drag", `${distance(moveEvent)}px`);
    const onEnd = (endEvent) => {
      grip.removeEventListener("pointermove", onMove);
      grip.removeEventListener("pointerup", onEnd);
      grip.removeEventListener("pointercancel", onEnd);
      delete this.panel.dataset.dragging;
      this.panel.style.removeProperty("--drag");
      if (endEvent.type === "pointerup" && distance(endEvent) > SHEET_CLOSE_DISTANCE) this.close();
    };
    grip.addEventListener("pointermove", onMove);
    grip.addEventListener("pointerup", onEnd);
    grip.addEventListener("pointercancel", onEnd);
  }
}
