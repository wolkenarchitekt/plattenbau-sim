# Marzahn 1984: a walk through a Plattenbau estate

A Three.js WebXR walk through an East Berlin housing estate ("Neubaugebiet") in October 1984.
It runs on desktop, on phones and on a Meta Quest. Everything is procedural: the concrete
panels, aggregate, tiles, asphalt, paving slabs, lawn, bark, leaves, net curtains, wall units
behind the windows, signs and number plates are painted at load time, and every sound is
synthesised with WebAudio. The app ships without image or audio files.

## What's there

- **WBS 70 slabs**: the standard GDR large-panel system on a 2.80 m storey grid with 3.60/2.40 m
  bays. Panels are exposed aggregate ("Waschbeton") with sealed joints, run-off streaks, rust
  bleeding from anchors and patched repairs. The cellar plinth is coarse river gravel, and
  stairwell strips have half-landing windows and ceramic tiles. Loggias are recessed, with
  ribbed coloured parapets, geraniums and laundry. Gable ends carry tile patterns. Each entrance
  has a concrete canopy, a lamp, a bell panel and an enamel house number. The roofs have
  machine rooms and a forest of TV antennas. Four 11-storey slabs, two 6-storey slabs and an
  18-storey tower; a fifth slab is still being assembled.
- **Windows with rooms behind them** (interior mapping): a GDR wall unit with the TV on,
  wallpaper, linoleum or parquet, kitchens with orange cabinets, the oil-painted stairwell
  hall with its letterboxes. Net curtains ("Gardinen"), drapes, pot plants on the sill and
  slightly tilted panes give each window its own reflection. Windows receive real shadows,
  and at dusk the lights come on one by one.
- **Street life**: Trabant 601, Wartburg 353 and Lada with GDR number plates. Traffic on the
  Allee der Kosmonauten stops at the light and for you. A cream and red Tatra KT4D tram runs
  the median, stops at the platform and rings its bell. The pedestrian lights show the
  Ampelmännchen.
- **Courtyard**: a rocket climbing frame, sandbox, swings, seesaw, a concrete ping-pong table,
  laundry poles, a carpet-beating rack (and someone using it), mushroom lamps, lawn hoops,
  bin shelters, hexagonal Waschbeton planters, desire paths and puddles.
- **Around it**: the Kaufhalle with its shop windows, a 35th anniversary banner, a
  Litfaßsäule, phone booths, a construction site with a working tower crane and panels in
  their racks. On the horizon: endless slabs, power-station chimneys with brown-coal smoke and
  the Fernsehturm.
- **Time of day**: autumn afternoon, grey morning, dusk and night, blended smoothly.
  Sodium and mercury lamps, lit windows across the whole estate, stars.

## Run

```sh
npm install
npm run dev        # https://<your-lan-ip>:5173 (self-signed cert)
```

### On the Quest

**Wi-Fi:** Put the headset on the same network and open `https://<your-pc-ip>:5173` in Quest
Browser. Accept the certificate warning (Advanced → Proceed), then press **ENTER VR**. Port 5173
has to be open in your firewall. On NixOS, add it to `networking.firewall.allowedTCPPorts` or
open it temporarily.

**USB (no firewall changes):** With developer mode on, run `adb reverse tcp:5173 tcp:5173` and
open `https://localhost:5173` in the headset.

The controller models are fetched from the WebXR input-profiles CDN, so the headset needs
internet access the first time.

### Without a headset

- **Desktop:** open the page and click to start.
- **Phone:** tap to start, then use the left half of the screen to walk and the right half to look.
- **Emulated Quest 2 (dev server only):** `https://localhost:5173/?emulate` loads Meta's IWER
  runtime with its DevUI.

## Controls

| Input                  | Action                                          |
| ---------------------- | ----------------------------------------------- |
| Mouse / WASD           | Look / walk (Shift: hurry)                      |
| T or the button        | Next time of day                                |
| M                      | Sound on/off                                    |
| Left stick (Quest)     | Walk (grip or stick click: hurry)               |
| Right stick            | Snap turn 30°                                   |
| A / X                  | Next time of day                                |
| B / Y                  | Sound on/off                                    |

## URL parameters

| Parameter            | Effect                                                         |
| -------------------- | -------------------------------------------------------------- |
| `tod=0..3`           | Start at afternoon, grey morning, dusk or night                |
| `pos=x,z&yaw=&pitch=`| Start position (metres) and view direction (degrees)           |
| `quality=low/high`   | Force the Quest profile (2k shadows, fewer tufts) or full quality |
| `fps`                | Frame rate, draw calls and triangles in the corner             |

The Quest browser gets the low profile automatically.

## How it is built

| File              | What it does                                                                 |
| ----------------- | ---------------------------------------------------------------------------- |
| `textures.js`     | Canvas painters for every texture, normal maps from height fields            |
| `plattenbau.js`   | WBS 70 generator: bays, panels with holes and reveals, loggias, entrances, roof |
| `windows.js`      | Instanced window frames and the interior-mapping glass shader                |
| `world.js`        | The estate layout: roads, paving, blocks, courtyard, Kaufhalle, building site |
| `props.js`        | Lamps, benches, playground, carpet rack, bins, planters, phone booth …      |
| `vegetation.js`   | Procedural trees (linden, maple, birch, poplar) and grass tufts              |
| `vehicles.js`     | Car models from extruded side profiles, traffic, the Tatra tram              |
| `landmarks.js`    | Far-away blocks, Fernsehturm, chimneys and smoke, the tower crane            |
| `sky.js`          | Sky dome, time-of-day presets, sun shadows that follow you, PMREM lighting   |
| `player.js`       | Desktop, touch and XR locomotion with collisions and kerb/step following     |
| `audio.js`        | Wind, city hum, sparrows, two-stroke engines, tram, carpet beating, footsteps |

Static geometry is merged per material and windows, trees, cars, sleepers, antennas and
loggia clutter are instanced. That keeps the estate at roughly 140 meshes and 500k
triangles, about 100 draw calls per eye after culling.

## Screenshots without a browser window

`tools/` has three small Playwright scripts that use a system Chromium (set `CHROME`):

```sh
CHROME=$(command -v chromium) node tools/shot.mjs "https://localhost:5173/?tod=2" out.png
CHROME=$(command -v chromium) node tools/views.mjs "https://localhost:5173/" view- '[[6,17,12,4,0],[10,-62.5,250,2,3]]'
CHROME=$(command -v chromium) node tools/xrtest.mjs "https://localhost:5173/?emulate=headless" xr.png
```
