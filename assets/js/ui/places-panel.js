import { formatLatLng } from "../utils/formatters.js?v=0.6.0";
import { byId, el, setText, syncList, whileBusy } from "./dom.js?v=0.6.0";
import { setIcon } from "./icons.js?v=0.6.0";

const COLORS = [
  ["#ff8d57", "Orange"],
  ["#ffd166", "Yellow"],
  ["#6fe0a8", "Green"],
  ["#5cc8ff", "Blue"],
  ["#b79cff", "Violet"],
  ["#ff6f91", "Pink"],
  ["#f4f7fa", "White"]
];

/** Checks the editor's values. Returns null, or the field to fix and why. */
export function validatePlace({ label, latitude, longitude }) {
  if (!label) return { field: "label", message: "Give this place a name." };
  if (!Number.isFinite(latitude) || Math.abs(latitude) > 90) {
    return { field: "latitude", message: "Latitude must be a number between -90 and 90." };
  }
  if (!Number.isFinite(longitude) || Math.abs(longitude) > 180) {
    return { field: "longitude", message: "Longitude must be a number between -180 and 180." };
  }
  return null;
}

/** The list of saved places and the form that creates or edits one. */
export class PlacesPanel {
  constructor({ onNew, onShow, onEdit, onRemove, onRemoveAll, onFrame, onDraftChange, onSubmit, onCancel }) {
    this.points = [];
    this.activeId = null;
    this.handlers = { onShow, onEdit, onRemove };
    this.form = byId("point-form");
    this.fields = { label: byId("label"), latitude: byId("latitude"), longitude: byId("longitude") };
    this.#buildSwatches();

    byId("point-search").addEventListener("input", () => this.render());
    byId("new-point").addEventListener("click", onNew);
    byId("frame-points").addEventListener("click", onFrame);
    byId("clear-all-points").addEventListener("click", onRemoveAll);
    byId("editor-back").addEventListener("click", onCancel);
    byId("cancel-point").addEventListener("click", onCancel);
    byId("delete-point").addEventListener("click", (event) => whileBusy(event.currentTarget, () => onRemove(this.editingId)));
    this.form.addEventListener("input", () => {
      this.#showError(null);
      onDraftChange(this.getDraft());
    });
    this.form.addEventListener("submit", async (event) => {
      event.preventDefault();
      const draft = this.getDraft();
      const problem = validatePlace(draft);
      this.#showError(problem);
      if (problem) {
        this.fields[problem.field].focus();
        return;
      }
      try {
        await whileBusy(byId("submit-point"), () => onSubmit(draft));
      } catch (error) {
        this.#showError({ message: error.message || "This place could not be saved." });
      }
    });
  }

  setPoints(points) {
    this.points = points;
    this.render();
  }

  /** Marks the place whose card is open on the globe. */
  setActive(id) {
    this.activeId = id;
    [...byId("points-list").children].forEach((row) => row.toggleAttribute("data-active", row.dataset.key === id));
  }

  render() {
    const query = byId("point-search").value.trim().toLocaleLowerCase();
    const visible = this.points.filter((point) => point.label.toLocaleLowerCase().includes(query));
    setText(byId("points-count"), this.points.length ? String(this.points.length) : "");
    byId("frame-points").hidden = this.points.length === 0;
    byId("clear-all-points").hidden = this.points.length < 2 || Boolean(query);
    byId("point-search").closest(".search").hidden = this.points.length === 0;

    const empty = byId("points-empty");
    empty.hidden = visible.length > 0;
    if (visible.length === 0) {
      empty.replaceChildren(
        el("h3", { text: query ? "No matches" : "No places yet" }),
        el("p", { text: query ? "Try another name." : "Click anywhere on the globe, or press New to enter coordinates." })
      );
    }

    syncList(byId("points-list"), visible, {
      key: (point) => point.id,
      create: (point) => this.#createRow(point.id),
      update: (row, point) => {
        row.style.setProperty("--pin", point.color);
        row.toggleAttribute("data-active", point.id === this.activeId);
        setText(row.querySelector("strong"), point.label);
        setText(row.querySelector("small"), formatLatLng(point.latitude, point.longitude, 2));
        row.querySelector("[data-action=edit]").setAttribute("aria-label", `Edit ${point.label}`);
        row.querySelector("[data-action=remove]").setAttribute("aria-label", `Remove ${point.label}`);
      }
    });
  }

  /** Fills the form. `point` is a saved place to edit, or the start of a new one. */
  openEditor({ id = null, label = "", latitude = null, longitude = null, color }, { focus = true } = {}) {
    this.editingId = id;
    this.fields.label.value = label;
    this.setPosition({ latitude, longitude });
    this.#setColor(color);
    this.#showError(null);
    byId("editor-title").textContent = id ? "Edit place" : "New place";
    byId("editor-hint").textContent = id
      ? "Click the globe to move it, or change the coordinates."
      : "Click the globe to set the position.";
    byId("submit-point").textContent = id ? "Save changes" : "Save place";
    byId("delete-point").hidden = !id;
    if (focus) this.fields.label.focus({ preventScroll: true });
  }

  setPosition({ latitude, longitude }) {
    const show = (value) => (value === null ? "" : String(Number(value.toFixed(5))));
    this.fields.latitude.value = show(latitude);
    this.fields.longitude.value = show(longitude);
  }

  getDraft() {
    const number = (input) => (input.value.trim() === "" ? Number.NaN : Number(input.value));
    return {
      label: this.fields.label.value.trim(),
      latitude: number(this.fields.latitude),
      longitude: number(this.fields.longitude),
      color: this.form.querySelector("input[name=color]:checked")?.value ?? COLORS[0][0]
    };
  }

  clearSearch() {
    byId("point-search").value = "";
  }

  #createRow(id) {
    const action = (name, icon, handler, tip) => {
      const button = el("button", { type: "button", className: "icon-button", data: { action: name, tip }, icon });
      button.addEventListener("click", () => whileBusy(button, () => handler(id)));
      return button;
    };
    return el(
      "li",
      { className: "row" },
      el(
        "button",
        { type: "button", className: "row__main", on: { click: () => this.handlers.onShow(id) } },
        el("i", { className: "dot" }),
        el("span", {}, el("strong"), el("small"))
      ),
      el(
        "div",
        { className: "row__actions" },
        action("edit", "edit", this.handlers.onEdit, "Edit"),
        action("remove", "trash", this.handlers.onRemove, "Remove")
      )
    );
  }

  #buildSwatches() {
    const swatch = (value, name) => {
      const node = el(
        "label",
        { className: "swatch", title: name },
        el("input", { type: "radio", name: "color", value }),
        el("span", { className: "visually-hidden", text: name })
      );
      node.style.setProperty("--pin", value);
      setIcon(node, "check");
      return node;
    };
    const picker = el("input", { type: "color", id: "custom-color", "aria-label": "Choose another colour" });
    this.customRadio = el("input", { type: "radio", name: "color", value: "#8899aa", tabindex: "-1", "aria-hidden": "true" });
    this.customSwatch = el("div", { className: "swatch swatch--custom", title: "Another colour" }, this.customRadio, picker);
    setIcon(this.customSwatch, "plus");
    picker.addEventListener("input", () => this.#setCustomColor(picker.value));
    byId("swatches").append(...COLORS.map(([value, name]) => swatch(value, name)), this.customSwatch);
  }

  #setColor(color) {
    const value = (color ?? COLORS[0][0]).toLowerCase();
    const preset = [...this.form.querySelectorAll("label.swatch input")].find((input) => input.value === value);
    if (preset) preset.checked = true;
    else this.#setCustomColor(value);
  }

  #setCustomColor(value) {
    this.customRadio.value = value;
    this.customRadio.checked = true;
    this.customSwatch.style.setProperty("--pin", value);
    byId("custom-color").value = value;
  }

  #showError(problem) {
    const error = byId("form-error");
    error.hidden = !problem;
    error.textContent = problem?.message ?? "";
    Object.entries(this.fields).forEach(([name, input]) => {
      input.setAttribute("aria-invalid", String(problem?.field === name));
    });
  }
}
