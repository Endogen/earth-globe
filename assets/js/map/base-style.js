/**
 * Recolours the OpenFreeMap "Liberty" style into the workspace's own dark map.
 *
 * The ocean matches the satellite imagery's, so zooming in reads as one continuous picture instead of
 * a cut from a photograph to a light street map. Geometry, filters, and line widths stay upstream's.
 */
export const MAP_PALETTE = {
  land: "#18212b",
  water: "#0a1728",
  waterway: "#17304a",
  green: "#1a2f2b",
  sand: "#26292a",
  ice: "#33414d",
  built: "#1d2731",
  building: "#263340",
  buildingEdge: "#304050",
  casing: "#10171f",
  path: "#33414f",
  minorRoad: "#33414f",
  secondaryRoad: "#46586a",
  primaryRoad: "#5b7086",
  motorway: "#8098b0",
  rail: "#2f3c49",
  border: "#c5d6e6",
  regionBorder: "#5a6b7c",
  text: "#e6edf4",
  textMuted: "#a3b3c2",
  textWater: "#9cc3e6",
  halo: "rgba(9, 14, 20, 0.88)"
};

/** The country border layer: the Earth layer goes directly beneath it, so borders stay visible from orbit. */
export const FIRST_OVERLAY_LAYER_ID = "boundary_2";
const OVERLAY_LINE_IDS = new Set([FIRST_OVERLAY_LAYER_ID, "boundary_disputed"]);
// Imagery hides the base map completely below this zoom, so its tiles are neither requested nor drawn.
const BASE_MAP_MIN_ZOOM = 2.8;

// Labels arrive in order of importance as the camera descends.
const LABEL_FADE_ZOOMS = {
  label_country_1: 1.7,
  label_country_2: 2.9,
  label_country_3: 3.4,
  water_name_point_label: 3.1,
  water_name_line_label: 3.3,
  label_city_capital: 3.6,
  label_city: 4.1
};
// Kept short, so that no resting zoom leaves a whole class of labels half visible.
const LABEL_FADE_RANGE = 0.2;

function lineColor(id) {
  const p = MAP_PALETTE;
  if (id.startsWith("waterway")) return p.waterway;
  if (id.startsWith("park")) return p.green;
  if (id === "boundary_3") return p.regionBorder;
  if (id.startsWith("boundary")) return p.border;
  if (id.startsWith("aeroway")) return p.minorRoad;
  if (id.includes("casing")) return p.casing;
  if (id.includes("rail")) return p.rail;
  if (id.includes("motorway")) return p.motorway;
  if (id.includes("trunk_primary")) return p.primaryRoad;
  if (id.includes("secondary_tertiary") || id.endsWith("_link")) return p.secondaryRoad;
  if (id.includes("path")) return p.path;
  return p.minorRoad;
}

function fillColor(id) {
  const p = MAP_PALETTE;
  if (id === "water") return p.water;
  if (/park|wood|grass|pitch|track|cemetery/.test(id)) return p.green;
  if (id.includes("ice")) return p.ice;
  if (id.includes("sand")) return p.sand;
  if (id === "building") return p.building;
  return p.built;
}

function textColor(id) {
  if (id.startsWith("water")) return MAP_PALETTE.textWater;
  if (/^(label_country|label_city|label_town)/.test(id)) return MAP_PALETTE.text;
  return MAP_PALETTE.textMuted;
}

function restyleLayer(layer, language) {
  const { id, type } = layer;
  const paint = { ...layer.paint };
  const next = { ...layer, paint };

  if (type === "background") paint["background-color"] = MAP_PALETTE.land;
  if (type === "raster") {
    // Shaded relief gives the mid zooms some terrain; it only has to whisper on a dark map.
    Object.assign(paint, {
      "raster-opacity": ["interpolate", ["linear"], ["zoom"], 3, 0.5, 6.8, 0],
      "raster-brightness-max": 0.34,
      "raster-saturation": -0.75,
      "raster-contrast": 0.25
    });
  }
  if (type === "fill") {
    if (paint["fill-pattern"]) {
      paint["fill-opacity"] = 0.08;
    } else {
      paint["fill-color"] = fillColor(id);
      if (paint["fill-outline-color"]) {
        paint["fill-outline-color"] = id === "building" ? MAP_PALETTE.buildingEdge : fillColor(id);
      }
    }
  }
  if (type === "fill-extrusion") {
    paint["fill-extrusion-color"] = MAP_PALETTE.building;
    paint["fill-extrusion-opacity"] = 0.72;
  }
  if (type === "line") paint["line-color"] = lineColor(id);
  if (type === "symbol") {
    Object.assign(paint, {
      "text-color": textColor(id),
      "text-halo-color": MAP_PALETTE.halo,
      "text-halo-width": 1.3,
      "text-halo-blur": 0.4
    });
    if (layer.layout?.["text-field"] && !id.includes("shield")) {
      next.layout = { ...layer.layout, "text-field": labelText(id, language) };
      if (id.startsWith("water_name")) next.layout["text-letter-spacing"] = 0.08;
    }
    // Road shields print dark text on their own light badge.
    if (id.includes("shield")) {
      paint["text-color"] = "#17202a";
      paint["text-halo-width"] = 0;
      paint["icon-opacity"] = 0.82;
    }
    if (id.startsWith("poi")) paint["icon-opacity"] = 0.75;
    if (id.startsWith("road_one_way")) paint["icon-opacity"] = 0.35;

    const start = LABEL_FADE_ZOOMS[id];
    if (start !== undefined) {
      const opacity = ["interpolate", ["linear"], ["zoom"], start, 0, start + LABEL_FADE_RANGE, 1];
      paint["text-opacity"] = opacity;
      paint["icon-opacity"] = opacity;
      // Invisible labels would still claim collision space, so keep them out of placement entirely.
      next.minzoom = Math.max(layer.minzoom ?? 0, start);
    }
  }

  if (OVERLAY_LINE_IDS.has(id)) {
    paint["line-opacity"] = ["interpolate", ["linear"], ["zoom"], 1, 0.16, 3, 0.34, 6, 0.6];
    paint["line-width"] = ["interpolate", ["linear"], ["zoom"], 1, 0.6, 5, 1.1, 12, 2.4];
  } else if (type !== "symbol" && type !== "background") {
    next.minzoom = Math.max(layer.minzoom ?? 0, BASE_MAP_MIN_ZOOM);
  }
  return next;
}

export function createBaseStyle(source, { language = "en" } = {}) {
  const layers = source.layers.map((layer) => restyleLayer(layer, language));
  const isOverlay = (layer) => OVERLAY_LINE_IDS.has(layer.id);
  return {
    ...source,
    projection: { type: "globe" },
    layers: [
      ...layers.filter((layer) => layer.type !== "symbol" && !isOverlay(layer)),
      ...layers.filter(isOverlay),
      ...layers.filter((layer) => layer.type === "symbol")
    ]
  };
}

/**
 * One name per label. Upstream prints every name twice, in Latin and in the local script; here places and
 * waters appear in the interface's language, and streets and shops as their signs have them.
 */
function labelText(id, language) {
  const local = [["get", "name:latin"], ["get", "name"]];
  return /^(label|water)/.test(id) ? ["coalesce", ["get", `name:${language}`], ["get", "name_en"], ...local] : ["coalesce", ...local];
}

/** Enough of a style to show the photographic globe when the map service cannot be reached. */
export function createFallbackStyle() {
  return {
    version: 8,
    projection: { type: "globe" },
    sources: {},
    layers: [{ id: "background", type: "background", paint: { "background-color": MAP_PALETTE.water } }]
  };
}

export async function loadBaseStyle(url, { timeoutMs = 10_000 } = {}) {
  const response = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
  if (!response.ok) throw new Error(`The map style returned ${response.status}`);
  return createBaseStyle(await response.json());
}
