import { getSolarElevation, getSolarPosition, smoothStep } from "../map/solar.js?v=0.6.0";
import { formatLatLng, UI_LOCALE } from "../utils/formatters.js?v=0.6.0";
import { byId, el, setText } from "./dom.js?v=0.6.0";
import { setIcon } from "./icons.js?v=0.6.0";

const MINUTE_MS = 60_000;
const DAY_MS = 86_400_000;
const TRACK_SAMPLES = 48;
const NIGHT = [28, 38, 66];
const DUSK = [206, 104, 66];
const DAY = [255, 214, 120];
// Days on which the seasons turn, to within a day in any year this century.
const PRESETS = [
  ["March equinox", 2, 20],
  ["June solstice", 5, 21],
  ["September equinox", 8, 22],
  ["December solstice", 11, 21]
];

const time = new Intl.DateTimeFormat(UI_LOCALE, { hour: "2-digit", minute: "2-digit" });
const utcTime = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "UTC" });
const day = new Intl.DateTimeFormat(UI_LOCALE, { weekday: "long", day: "numeric", month: "long", year: "numeric" });
const shortDay = new Intl.DateTimeFormat(UI_LOCALE, { day: "numeric", month: "short" });

const startOfDay = (date) => new Date(date.getFullYear(), date.getMonth(), date.getDate());
const pad = (value) => String(value).padStart(2, "0");
const toDateValue = (date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;

/** Colour of the sky's light for a solar elevation: night, dusk, then day. */
export function getDaylightColor(elevation) {
  const dusk = smoothStep(-14, -1, elevation);
  const daylight = smoothStep(-1, 12, elevation);
  const channels = NIGHT.map((night, index) => {
    const low = night + (DUSK[index] - night) * dusk;
    return Math.round(low + (DAY[index] - low) * daylight);
  });
  return `rgb(${channels.join(" ")})`;
}

/**
 * The moment `progress` (0 to 1) of the way between two dates. Whole days are skipped at the same time of
 * day, so a jump across months glides through the seasons instead of spinning through every night.
 */
export function interpolateDate(from, to, progress) {
  const difference = to.getTime() - from.getTime();
  const wholeDays = Math.round(difference / DAY_MS);
  const remainder = difference - wholeDays * DAY_MS;
  return new Date(from.getTime() + Math.round(wholeDays * progress) * DAY_MS + remainder * progress);
}

/** Time controls for the Sun, in the user's own time zone. */
export class DaylightPanel {
  constructor({ onScrub, onJump, onTogglePlay, onNow, onOpen }) {
    this.date = new Date();
    this.trackKey = null;
    const slider = byId("solar-time-slider");
    slider.addEventListener("input", () => {
      onScrub(new Date(startOfDay(this.date).getTime() + Number(slider.value) * MINUTE_MS));
    });
    byId("solar-date").addEventListener("change", (event) => {
      const [year, month, date] = event.target.value.split("-").map(Number);
      if (year) onJump(this.#sameTimeOn(year, month - 1, date));
    });
    byId("solar-play").addEventListener("click", onTogglePlay);
    byId("solar-now").addEventListener("click", onNow);
    byId("time-pill").addEventListener("click", onOpen);
    byId("solar-presets").append(...PRESETS.map(([label, month, date]) => el("button", {
      type: "button",
      className: "chip",
      text: label,
      on: { click: () => onJump(this.#sameTimeOn(this.date.getFullYear(), month, date)) }
    })));
  }

  update({ date, position, live, playing }) {
    this.date = date;
    const minutes = date.getHours() * 60 + date.getMinutes();
    setText(byId("solar-clock"), time.format(date));
    byId("solar-clock").dateTime = date.toISOString();
    setText(byId("solar-date-label"), `${day.format(date)}, ${utcTime.format(date)} UTC`);
    const slider = byId("solar-time-slider");
    if (Number(slider.value) !== minutes) slider.value = String(minutes);
    slider.setAttribute("aria-valuetext", time.format(date));
    if (document.activeElement !== byId("solar-date")) byId("solar-date").value = toDateValue(date);
    setText(
      byId("solar-position"),
      `The Sun is straight overhead at ${formatLatLng(position.latitude, position.longitude, 1)}.`
    );
    byId("solar-now").disabled = live;
    byId("solar-play").lastChild.textContent = playing ? "Pause" : "Play the day";
    setIcon(byId("solar-play"), playing ? "pause" : "play");

    byId("time-pill").dataset.live = String(live);
    setText(byId("time-pill-mode"), live ? "Live" : shortDay.format(date));
    setText(byId("time-pill-time"), time.format(date));
  }

  /** Paints the slider with that day's light at a place, so dawn and dusk can be read off it. */
  paintTrack({ latitude, longitude }) {
    const midnight = startOfDay(this.date).getTime();
    const key = `${midnight}:${latitude.toFixed(0)}:${longitude.toFixed(0)}`;
    if (key === this.trackKey) return;
    this.trackKey = key;
    const stops = Array.from({ length: TRACK_SAMPLES + 1 }, (_, index) => {
      const position = getSolarPosition(new Date(midnight + (index / TRACK_SAMPLES) * DAY_MS));
      return getDaylightColor(getSolarElevation(position, latitude, longitude));
    });
    byId("day-track").style.background = `linear-gradient(90deg, ${stops.join(", ")})`;
    setText(byId("day-track-label"), `Light through the day at ${formatLatLng(latitude, longitude, 0)}, the centre of the view.`);
  }

  #sameTimeOn(year, month, date) {
    return new Date(year, month, date, this.date.getHours(), this.date.getMinutes());
  }
}
