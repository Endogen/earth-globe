# Earth Marker Studio

A private, self-hosted globe for placing and managing points, locating your own Android devices on demand, and watching the real day/night cycle move across a photographic Earth.

![Earth Marker Studio showing the globe at dusk over Europe and Africa, with the Places panel open](docs/screenshots/app-overview.png)

## Features

- Python backend using FastAPI
- MapLibre GL JS front end with globe projection
- a full-bleed globe with a slim tool rail and one floating panel, which become a tab bar and a swipeable sheet on phones
- a globe that appears from a small preview and sharpens in place, without a loading screen or dropped frames
- astronomically accurate live day/night terminator with a smooth solar-elevation twilight gradient, rendered per pixel on the GPU and covering the poles
- photographic globe from orbit: NASA Blue Marble imagery, Black Marble city lights at night, sun glint on the oceans, a sun-lit atmosphere, and a sidereal starfield, fading into the vector map as you zoom in
- smooth frame-synchronised auto-rotation that eases back in after you interact
- daylight controls in your local time (UTC alongside): scrub or play a day, or glide to a solstice or equinox
- place cards on the globe with coordinates, current daylight, and actions
- a dark street map with English labels, derived from OpenFreeMap's OSM vector tiles; the globe keeps working without it
- persisted point storage in `data/points.json`
- add, edit, move, and remove point workflows from both the map and the panel, with undo
- modular frontend and backend code instead of a single browser script
- atomic JSON persistence and validated API payloads
- responsive desktop/mobile controls with reduced-motion support
- private Android device registration with one-time pairing codes
- on-demand, accuracy-aware device locations rendered separately from saved points
- authenticated workspace access with expiring HttpOnly sessions, hashed device credentials, revocation, and SQLite tracking history
- searchable saved points, visible request failures, and keyboard-friendly editor navigation
- cached point reads, cross-process write locks, and map rendering that pauses when hidden
- a sideloadable Android companion with a foreground service and durable result retries
- Python API tests, JavaScript unit tests, and Android JVM tests

## Stack

- Backend: FastAPI + Uvicorn
- Frontend: MapLibre GL JS, modular ES modules, custom CSS
- Storage: local JSON repository
- Device tracking storage: SQLite
- Android companion: native Java, Android 8.0+, foreground service, fused location provider
- Map style: `https://tiles.openfreemap.org/styles/liberty`

## Project layout

```text
.
├── assets/
│   ├── js/
│   │   ├── api/        # HTTP client
│   │   ├── location/   # browser geolocation
│   │   ├── map/        # globe, camera, map style, Sun
│   │   ├── state/      # places and devices stores
│   │   ├── ui/         # shell, panels, place card, messages
│   │   ├── utils/
│   │   └── main.js     # wires everything together
│   ├── styles/
│   └── textures/
├── android/
│   └── app/
├── data/
│   └── points.json
├── docs/
│   └── screenshots/
├── downloads/
├── scripts/
│   ├── build_android.sh
│   └── build_globe_textures.py
├── src/
│   └── earth_globe_demo/
├── tests/
│   ├── js/
│   └── test_*.py
├── index.html
├── package.json
├── pyproject.toml
├── uv.lock
└── README.md
```

## Run locally

Install the locked Python dependencies, including the development tools:

```bash
cd earth-globe
uv sync --dev
```

Start the app:

```bash
uv run uvicorn earth_globe_demo.main:app --reload --host 127.0.0.1 --port 8132
```

Then open `http://127.0.0.1:8132`.

To expose the app beyond your machine, choose the host and network controls deliberately; the default command binds only to localhost.

## Private Android tracking

Earth Tracker runs on a standard, unrooted Android phone. Once you start tracking, you can close the app screen. A foreground service keeps the connection to your server open. It requests one high-accuracy location fix only when the website asks, saves the result to a durable on-device outbox, and retries the upload until the server acknowledges it. The server also redelivers commands that were not completed.

### 1. Download or build the APK

On your phone, open **Devices → Pair a phone → Download app** to get the [latest Earth Tracker APK](https://github.com/Endogen/earth-globe/releases/latest/download/earth-tracker.apk) from GitHub. The button shows the latest release version. When publishing, use a tag such as `android-v0.2.2` and attach the APK as `earth-tracker.apk`.

**Devices** shows the last version each phone reported and offers an update link for older versions. The version refreshes when the phone contacts the server, so you can update without pairing again. The server caches GitHub release information for five minutes. If the lookup fails, the download still works and version comparisons pause until the next successful check.

To build your own APK, install Android SDK 36 and Java 17, then run:

```bash
./scripts/build_android.sh
```

This produces a debug-signed APK at `downloads/earth-tracker.apk`. FastAPI serves this local build at `/downloads/earth-tracker.apk`. The Download app button always uses GitHub.

The debug signature is suitable for personal sideloading. Keep the same signing key if you want later APKs to install as updates over the existing app.
Debug builds allow plain HTTP only so a phone can reach a private LAN address during local testing; release builds reject cleartext traffic. Prefer HTTPS or an encrypted private network whenever possible because device credentials and coordinates are sensitive.

### 2. Make the server reachable

The phone must be able to reach the same FastAPI server address that you enter in the Android app.

- On a trusted home network, bind Uvicorn to the computer's LAN interface and use its private IP address.
- For access away from home, expose the server through an authenticated private network or an HTTPS reverse proxy. Do not expose an unencrypted public HTTP endpoint.
- `localhost` on the phone refers to the phone itself, not the computer running this project.

Example for a trusted LAN:

```bash
uv run uvicorn earth_globe_demo.main:app --host 0.0.0.0 --port 8132
```

### 3. Unlock and pair

On first startup, the server generates a random control key in `data/tracking-admin-token.txt` with owner-only filesystem permissions. You can instead supply a stable secret with at least 24 characters:

```bash
EARTH_GLOBE_ADMIN_TOKEN='replace-with-a-long-random-secret' \
  uv run uvicorn earth_globe_demo.main:app --host 0.0.0.0 --port 8132
```

Then:

1. Open the website, choose Places or Devices, and paste the control key. This unlocks both.
2. In Devices, choose Pair a phone and create a one-time pairing code.
3. Install and open Earth Tracker on the phone.
4. Enter the server base address, device name, and pairing code.
5. Grant precise location, choose Allow all the time, and disable battery restrictions for Earth Tracker.
6. Press Start reliable tracking. You can stop the service from the app at any time.

The pairing code is valid once for ten minutes. Location requests also remain queued for ten minutes if the phone is temporarily offline. A location captured before a timeout is still accepted when the durable outbox reconnects later. The resulting device credential is stored only in the app's private storage, excluded from Android backup and device transfer, and represented on the server only by its SHA-256 hash. Unpairing from the website revokes the credential and deletes that device's location history.

### App updates

Install [v0.2.3 or later](https://github.com/Endogen/earth-globe/releases/latest/download/earth-tracker.apk) manually once to get update alerts. In Earth Tracker, scroll to **App updates**. If alerts are off, tap **Enable update alerts** and allow notifications. Keep the **App updates** channel enabled. You can turn off **Device tracking connection** separately.

Android schedules a check about every six hours when a network is available. Checks can run while tracking is off. Earth Tracker contacts GitHub directly without sending your device token, server address or location. Android may defer checks to save battery. Use **Check for updates** at any time, including after dismissing an alert.

Tap an alert to download the APK from the indicated GitHub release. Earth Tracker checks the file size, SHA-256 digest, package name, version and signing certificate. Android asks you to confirm **Update**. The first time, Android may ask you to open **Settings** and allow installs from Earth Tracker. You can revoke this permission after installation.

For self-built APKs, use your original signing key to build updates. An APK signed with a different key cannot update your installation.

### Hide the ready notification

Start tracking first. Android can turn the channel back on the first time the service runs. Once tracking is running, open Earth Tracker → Connection → **Connection notification settings** and turn off **Device tracking connection**. Leave app notifications enabled so future prompts can use a separate channel. This setting also hides the Stop button on the notification. Use **Stop tracking** in the app instead.

On Android 13 and later, new installs start with all notifications off. If you see **App notification settings**, the ready notification is already hidden. You can enable app notifications there, then return to Earth Tracker to manage the connection channel separately.

Android requires the foreground service to post a notification even when you hide it. Android can still show Earth Tracker in **Active apps** and indicate when location is in use.

### Reliability limits

The foreground connection and retry protocol are designed for reliable personal use, but Android cannot provide an absolute guarantee. A request cannot complete while the phone has no network, Location Services are disabled, the app is force-stopped, or the device is powered off. The website therefore shows connection state, request state, location capture time, accuracy, and whether a recent cached fix had to be used.

## Workspace access and upgrades

Since version 0.4, **all** point reads and writes are protected by the same control key used for device administration, so API scripts must include `Authorization: Bearer <control-key>` for `/api/points`. Version 0.5 replaces the day/night overlay with the GPU globe layer described below, and version 0.6 redesigns the interface; neither needs a data migration. After any update, reload the browser to load the new versioned frontend modules; existing point files and device registrations continue to work.

The browser exchanges the control key for a random session cookie; the key is cleared from the form and never written to browser storage. Sessions are stored as hashes in SQLite, expire after eight hours, and use `HttpOnly`, `SameSite=Strict`, and `Secure` on HTTPS. Lock revokes the session and clears visible points, device details, browser geolocation, and the selected map view. Other open tabs are notified. Changing the server control key and restarting invalidates sessions issued under the old key.

Login and pairing each allow ten attempts per client IP per minute. Rate-limit state is shared through SQLite. If you run behind an HTTPS reverse proxy, preserve the public Host and configure Uvicorn to trust forwarded headers **only from your proxy**, so origin checks, Secure cookies, and client-IP limits work correctly. API responses use `Cache-Control: no-store`; application assets revalidate to avoid stale authentication code after upgrades.

This remains a private, single-owner workspace. It does not provide separate user accounts, roles, MFA, or SSO. The local HTTP development workflow is supported; use HTTPS for remote access. If you change the map style or external asset hosts, update the content security policy in `main.py` too.

Point storage uses cross-process file locks on a local filesystem and an atomic JSON replace. Reads cache validated points until the file changes. SQLite connections are explicitly closed after each operation. The globe suspends rotation in hidden tabs, skips unchanged device geometry, and only re-uploads Sun uniforms when the solar slider moves, so scrubbing time is cheap. The map load timeout only runs while the tab is visible, because background tabs receive no animation frames.

## Globe rendering

![Pitched view at dusk: daylit Sahara and Atlantic sun glint on the left, city lights of the Nile, Middle East and Europe on the night side, and the sun-lit atmosphere along the horizon](docs/screenshots/globe-terminator.png)

`assets/js/map/earth-layer.js` is a MapLibre custom WebGL layer drawn above the base map and below labels. While MapLibre renders the globe, it draws a full latitude/longitude sphere (so the polar caps beyond Web Mercator's ±85.05° are lit correctly). Once MapLibre switches to flat rendering at high zoom, it instead shades every screen pixel by intersecting its camera ray with the ground, using a projection re-based on the view centre in float64; a world-spanning mesh cannot be projected precisely enough in float32 at street level and would leave the far edge of pitched views unshaded. Both paths share one lighting function, which blends:

- satellite imagery at low zoom, fading out between zoom 3.6 and 5.4 in favour of the vector map
- night shading from the true solar elevation of every pixel, with a warm dusk band; moonlit land stays faintly visible from orbit, and the shading is gone by zoom 7 so streets stay readable
- city lights that switch on through civil twilight, sampled bicubically from an 8192 px texture (4096 px on GPUs with smaller texture limits); each pixel measures how many CSS pixels one texel covers and the lights are fully gone before that reaches 3, so the ~5 km data is never magnified into a smear
- a specular sun glint on water, masked to oceans and lakes
- a ray-marched atmosphere lit by the Sun (so the limb is only bright where it is day), faint night-side airglow, and stars fixed to Greenwich sidereal time

Labels arrive in order of importance as you descend: large countries from orbit, then smaller ones, seas, capitals, and cities. Auto-rotation and the glides that make room for a panel share one camera update per animation frame. Rotation pauses while you drag, zoom, or fly to a place, resumes just under a second after you let go, and eases back up to full speed.

Loading is progressive. A 65 KB preview reveals the globe, then the sharp day (5400 px), night, and water textures are uploaded one 256-row strip per frame and faded in, so no single frame has to absorb a whole texture. Street-map tiles are only requested once the camera comes close enough to need them. If the street map cannot be loaded, the globe says so and carries on alone.

Textures are decoded off the main thread with `createImageBitmap` and are served by the app itself from `assets/textures` rather than fetched from an external imagery service. The equirectangular textures in `assets/textures` are generated from public-domain sources (NASA Blue Marble Next Generation, NASA Black Marble 2016, Natural Earth 1:50m land and lakes). Large lakes that Blue Marble leaves pure black are given a deep-water colour. Rebuild them with:

```bash
uv run --with pillow python scripts/build_globe_textures.py
```

## Adding a feature

The interface does not know its tools by name, so a new one (routing, for example) needs no changes to navigation, motion, or the mobile layout.

**A tool with its own panel.** Add a section to `#panel` in `index.html`, with an icon name from `assets/js/ui/icons.js`. It gets a rail button on desktop and a tab on phones. `data-private` puts it behind the workspace lock.

```html
<section class="tool" data-tool="routes" data-label="Routes" data-icon="route" data-private hidden>
  <header class="tool__header"><h2>Routes</h2></header>
  <div class="tool__body">…</div>
</section>
```

**An action on a place.** Register it once and it appears on the card of every place it applies to, whether that is a clicked spot, a saved place, a device, or your own location:

```js
registerPlaceAction({
  label: "Directions",
  icon: "route",
  when: (place) => place.kind !== "draft",
  run: (place) => routes.planTo(place)
});
```

`main.js` connects panels, stores, and the map. Panels only receive data and report what the user did, and the map only emits events. Colours, spacing, and motion are custom properties at the top of `assets/styles/app.css`. Module imports carry a `?v=` version; raise it in every import and in `index.html` when you release.

## Quality checks

```bash
uv run ruff check .
uv run pytest
npm test
uv run python scripts/benchmark_storage.py
cd android && ./gradlew assembleDebug lintDebug testDebugUnitTest
```

## API

- `GET /api/health`
- `GET /api/config`
- `POST /api/auth/session` (exchange control key for an eight-hour browser session)
- `GET /api/auth/session` (check session)
- `DELETE /api/auth/session` (revoke session)
- `GET /api/points` (control key or session)
- `DELETE /api/points` (control key or session)
- `POST /api/points` (control key or session)
- `PUT /api/points/{point_id}` (control key or session)
- `DELETE /api/points/{point_id}` (control key or session)
- `GET /api/tracking/status` (local APK availability and latest GitHub APK version)
- `POST /api/devices/pairing-codes` (control key)
- `GET /api/devices` (control key)
- `POST /api/devices/{device_id}/location-requests` (control key)
- `DELETE /api/devices/{device_id}` (control key)
- `POST /api/device/register` (one-time pairing code)
- `GET /api/device/commands` (device credential, long poll)
- `POST /api/device/location-requests/{request_id}/locating` (device credential)
- `POST /api/device/location-results` (device credential)
- `POST /api/device/location-failures` (device credential)

Set `EARTH_GLOBE_ADMIN_TOKEN` in your shell to your existing control key before running these examples.

Example create request:

```bash
curl -X POST http://127.0.0.1:8132/api/points \
  -H "Authorization: Bearer ${EARTH_GLOBE_ADMIN_TOKEN}" \
  -H 'Content-Type: application/json' \
  -d '{
    "label": "Operations Hub",
    "latitude": 37.7749,
    "longitude": -122.4194,
    "color": "#ff8d57"
  }'
```

Example update request:

```bash
curl -X PUT http://127.0.0.1:8132/api/points/<point-id> \
  -H "Authorization: Bearer ${EARTH_GLOBE_ADMIN_TOKEN}" \
  -H 'Content-Type: application/json' \
  -d '{
    "label": "Operations Hub Updated",
    "latitude": 37.78,
    "longitude": -122.42,
    "color": "#ff8d57"
  }'
```

## Interaction model

- Click the globe to see a spot's coordinates and daylight, and save it from its card
- Shift-click the globe to save a place at once
- Click a place or device to see its card; choose it in the list to fly there
- Drag a place to move it, or Alt-click it to remove it; both can be undone
- While adding or editing a place, click the globe to set its position
- Search places by name without hiding the others on the globe
- `Show all places on the globe` in the panel header frames every saved place
- The buttons on the globe pause rotation, show the whole globe, find your location, face north, and zoom
- Open Daylight, or the clock in the corner, to scrub or play the day, jump to a date, solstice, or equinox, and return to live time
- `Esc` closes whatever is open; on phones, swipe the sheet down
- Help lists these shortcuts

## Notes

- The backend serves both the API and the frontend assets.
- Point data persists in `data/points.json`.
- Device registrations, requests, and location samples persist in `data/tracking.sqlite3` and are intentionally excluded from Git.
- The browser uses an expiring HttpOnly session cookie. API scripts can continue to use the control key as a Bearer header.
- Browser geolocation generally requires `https` or `localhost`; insecure remote `http` access may not allow the current-location feature.
- Location access is requested only after selecting the location button.
- Attribution is shown in the map UI for OpenFreeMap, OpenStreetMap contributors, and NASA imagery.
- Solar calculations run locally in the browser and require no external astronomy service.
- Writes to `data/points.json` use an atomic replace so interrupted writes cannot leave a partially written JSON document.
