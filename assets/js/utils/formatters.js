/** English, like the interface, with the date and clock conventions of the user's own region. */
export const UI_LOCALE = (() => {
  try {
    const { region } = new Intl.Locale(globalThis.navigator?.language ?? "en-GB").maximize();
    return Intl.getCanonicalLocales(`en-${region}`)[0];
  } catch {
    return "en-GB";
  }
})();

export function normalizeLongitude(value) {
  const longitude = Number(value);
  return ((longitude + 180) % 360 + 360) % 360 - 180;
}

export function normalizeCoordinates({ latitude, longitude }) {
  return {
    latitude: Math.min(90, Math.max(-90, Number(latitude))),
    longitude: normalizeLongitude(longitude)
  };
}

/** Coordinates as people write them: 52.5200° N, 13.4050° E. */
export function formatLatLng(latitude, longitude, digits = 4) {
  const part = (value, positive, negative) =>
    `${Math.abs(Number(value)).toFixed(digits)}° ${Number(value) >= 0 ? positive : negative}`;
  return `${part(latitude, "N", "S")}, ${part(longitude, "E", "W")}`;
}

const RELATIVE_UNITS = [
  ["day", 86_400],
  ["hour", 3_600],
  ["minute", 60]
];

/** "2 hours ago", falling back to a date once a relative time stops being useful. */
export function formatRelativeTime(value, now = Date.now()) {
  const seconds = Math.round((new Date(value).getTime() - now) / 1000);
  if (Math.abs(seconds) < 45) return "just now";
  if (Math.abs(seconds) > 7 * 86_400) return formatTimestamp(value);
  const [unit, size] = RELATIVE_UNITS.find(([, length]) => Math.abs(seconds) >= length) ?? ["minute", 60];
  const amount = Math.trunc(seconds / size) || Math.sign(seconds);
  return new Intl.RelativeTimeFormat("en", { numeric: "auto" }).format(amount, unit);
}

export function formatDistance(metres) {
  return metres < 1000 ? `${Math.round(metres)} m` : `${(metres / 1000).toFixed(metres < 10_000 ? 1 : 0)} km`;
}

export function formatTimestamp(value) {
  return new Intl.DateTimeFormat(UI_LOCALE, {
    dateStyle: "medium",
    timeStyle: "short"
  }).format(new Date(value));
}

export function formatApiErrorDetail(detail) {
  if (typeof detail === "string") {
    return detail;
  }

  if (Array.isArray(detail)) {
    const messages = detail
      .map((issue) => {
        if (!issue || typeof issue !== "object") {
          return null;
        }

        const field = Array.isArray(issue.loc) ? issue.loc.at(-1) : null;
        const message = typeof issue.msg === "string" ? issue.msg : null;
        if (!message) {
          return null;
        }

        return field ? `${String(field).replaceAll("_", " ")}: ${message}` : message;
      })
      .filter(Boolean);

    if (messages.length > 0) {
      return messages.join(" · ");
    }
  }

  return null;
}
