import { el, whileBusy } from "./dom.js?v=0.6.0";

const actions = [];

/**
 * Adds a button to the card that opens on the globe. `when(place)` decides whether it applies, and
 * `label` may depend on the place. This is where features that start from a place plug in, for example
 * { id: "directions", label: "Directions", icon: "route", when: () => true, run: (place) => … }.
 */
export function registerPlaceAction(action) {
  actions.push(action);
}

/** Says in words how the Sun stands at a place. */
export function describeDaylight(elevation) {
  const degrees = Math.round(Math.abs(elevation));
  if (elevation >= 6) return { icon: "sun", text: `Daylight, sun ${degrees}° high` };
  if (elevation >= 0) return { icon: "sun", text: "Low sun near the horizon" };
  if (elevation >= -12) return { icon: "moon", text: "Twilight" };
  return { icon: "moon", text: "Night" };
}

/** `place`: { kind, title, latitude, longitude, color?, lines: [{ icon?, text }] } */
export function createPlaceCard(place, { onClose }) {
  const buttons = actions
    .filter((action) => action.when(place))
    .map((action) => {
      const button = el("button", {
        type: "button",
        className: action.iconOnly ? "icon-button" : `button${action.primary ? " button--primary" : ""}`,
        text: action.iconOnly ? undefined : action.label,
        icon: action.icon,
        "aria-label": action.iconOnly ? action.label : null,
        "data-tip": action.iconOnly ? action.label : null
      });
      button.addEventListener("click", () => whileBusy(button, () => action.run(place)));
      return button;
    });
  const heading = el("h3", {}, place.color && el("i", { className: "dot" }), el("span", { text: place.title }));
  if (place.color) heading.style.setProperty("--pin", place.color);
  return el(
    "article",
    { className: "place-card" },
    heading,
    el("button", { type: "button", className: "icon-button place-card__close", icon: "close", "aria-label": "Close", on: { click: onClose } }),
    ...place.lines.map((line) => el("p", { text: line.text, icon: line.icon })),
    buttons.length > 0 && el("div", { className: "place-card__actions" }, ...buttons)
  );
}
