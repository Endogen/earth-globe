export function emptyFeatureCollection() {
  return {
    type: "FeatureCollection",
    features: []
  };
}

export function pointsToFeatureCollection(points) {
  return {
    type: "FeatureCollection",
    features: points.map((point) => ({
      type: "Feature",
      id: point.id,
      geometry: {
        type: "Point",
        coordinates: [point.longitude, point.latitude]
      },
      properties: {
        id: point.id,
        label: point.label,
        color: point.color,
        created_at: point.created_at
      }
    }))
  };
}

export function currentLocationToFeatureCollection(location) {
  if (!location) {
    return emptyFeatureCollection();
  }

  return {
    type: "FeatureCollection",
    features: [
      {
        type: "Feature",
        id: "current-location",
        geometry: {
          type: "Point",
          coordinates: [location.longitude, location.latitude]
        },
        properties: {
          label: "You are here"
        }
      }
    ]
  };
}

export function trackedDevicesToFeatureCollection(devices) {
  return {
    type: "FeatureCollection",
    features: devices
      .filter((device) => device.latest_location)
      .map((device) => ({
        type: "Feature",
        id: device.id,
        geometry: {
          type: "Point",
          coordinates: [device.latest_location.longitude, device.latest_location.latitude]
        },
        properties: {
          id: device.id,
          label: device.name,
          accuracy: device.latest_location.accuracy,
          captured_at: device.latest_location.captured_at
        }
      }))
  };
}

const EARTH_RADIUS_METRES = 6_371_008.8;

/** Ring of [longitude, latitude] pairs at a true ground distance from a coordinate. */
export function createGroundCircle({ latitude, longitude }, radiusMetres, steps = 64) {
  const angular = radiusMetres / EARTH_RADIUS_METRES;
  const lat = (latitude * Math.PI) / 180;
  const ring = Array.from({ length: steps }, (_, index) => {
    const bearing = (index / steps) * 2 * Math.PI;
    const targetLat = Math.asin(
      Math.sin(lat) * Math.cos(angular) + Math.cos(lat) * Math.sin(angular) * Math.cos(bearing)
    );
    const deltaLng = Math.atan2(
      Math.sin(bearing) * Math.sin(angular) * Math.cos(lat),
      Math.cos(angular) - Math.sin(lat) * Math.sin(targetLat)
    );
    return [longitude + (deltaLng * 180) / Math.PI, (targetLat * 180) / Math.PI];
  });
  return [...ring, ring[0]];
}

/** Accuracy discs for every fix that reports one, so an imprecise location never looks like a precise one. */
export function accuracyToFeatureCollection({ currentLocation = null, devices = [] }) {
  const fixes = [
    ...(currentLocation ? [{ kind: "me", ...currentLocation }] : []),
    ...devices.filter((device) => device.latest_location).map((device) => ({ kind: "device", ...device.latest_location }))
  ];
  return {
    type: "FeatureCollection",
    features: fixes
      .filter((fix) => fix.accuracy > 0)
      .map((fix) => ({
        type: "Feature",
        geometry: { type: "Polygon", coordinates: [createGroundCircle(fix, fix.accuracy)] },
        properties: { kind: fix.kind }
      }))
  };
}
