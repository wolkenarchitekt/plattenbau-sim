# Marzahn 1984: a walk through a Plattenbau estate

A Three.js WebXR walk through a real East Berlin housing estate in October 1984: the blocks
around 52.5476 N, 13.5639 E in Marzahn, between Raoul-Wallenberg-Straße (in 1984:
Bruno-Leuschner-Straße), Oppermannstraße and the old village, and the town around them for
about 2 km in every direction. You can walk a kilometre out from the start and fly 1.4 km;
the detail is built around wherever you are. The map (every building
footprint, entrance, road, footpath, tram track, car park, playground, street tree, lamp
and bench) comes from OpenStreetMap. Everything you see is procedural: the concrete panels,
aggregate, tiles, render, roof tiles, asphalt, paving slabs, lawn, bark, leaves, net curtains,
wall units behind the windows, signs and number plates are painted at load time, and every
sound is synthesised with WebAudio. The app ships without image or audio files.

Map data © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors, available
under the Open Database Licence (ODbL).

[![Walking along Bruno-Leuschner-Straße, taking off over the slabs, and dusk turning to night](media/demo.webp)](media/demo.mp4)

One take, 26 seconds ([full-quality MP4](media/demo.mp4)): along Bruno-Leuschner-Straße past
the parked cars, up over the slabs with the Klingenberg chimneys smoking on the horizon, and on
through dusk into night as the windows light up. Recorded with `tools/screencast.mjs`.

[![The three identical slabs next to the start point: their gables side by side, the loggias of the middle one, its windows lighting up at dusk](media/three-blocks.webp)](media/three-blocks.mp4)

The three identical 11-storey slabs next to the start point, 26 seconds
([full-quality MP4](media/three-blocks.mp4)): their gables side by side from the west, down into
the courtyard past the playground and along the loggias of the middle one, then up its facade
as dusk falls and the windows light up one by one.

## Live version

**<https://wolkenarchitekt.github.io/plattenbau-sim/>**

Open it in Quest Browser and press **ENTER VR**, or click (on a phone: tap) to start on the
desktop. GitHub Pages serves it over real HTTPS, so there is no certificate warning, no port to
open and no USB cable. The first load builds the whole estate and takes a few seconds.

`.github/workflows/pages.yml` builds and deploys it on every push to `marzahn`. It needs Pages
switched on once: Settings → Pages → Build and deployment → Source: **GitHub Actions**.

## What's there

- **The real estate**: every block stands on its OpenStreetMap footprint with its real number
  of storeys, so L-shapes, staggered slabs and the long curved blocks come out right. The
  generator wraps each footprint edge by edge. Edges with mapped entrances get stairwell bays
  exactly there, with the real house numbers. The opposite side gets the loggias, and short end
  edges become blank gables.
- **WBS 70 slabs**: the standard GDR large-panel system on a 2.80 m storey grid. Panels are
  exposed aggregate ("Waschbeton") with sealed joints, run-off streaks, rust bleeding from
  anchors and patched repairs. The cellar plinth is coarse river gravel. Stairwell strips
  have half-landing windows and ceramic tiles. The recessed loggias have ribbed coloured
  parapets, geraniums, laundry and the odd awning. Entrances have a canopy, a lamp, a bell panel
  and an enamel house number. The roofs have lift machine rooms and a forest of TV antennas.
  Gables are blank, also where the slab steps in a few metres before its end. Two of the three
  identical slabs at Oppermannstraße have the abstract paintings of the real ones on their west
  gables, traced from aerial views: bars of blue and aubergine with black double lines.
- **Windows with rooms behind them** (interior mapping): a GDR wall unit with the TV on,
  wallpaper, linoleum or parquet, kitchens with orange cabinets, the oil-painted stairwell
  hall with its letterboxes, shelves in the Kaufhalle. Net curtains ("Gardinen"), drapes, pot
  plants on the sill and slightly tilted panes give each window its own reflection. At dusk
  the lights come on one by one.
- **The old village** next door: rendered houses with tiled roofs, garage rows, sheds, fences
  and fruit trees.
- **Street life**: the three most common cars of each period, in the real car parks and on the
  roads: Trabant 601, Wartburg 353 and Lada 1200 with GDR number plates for 1984, VW Golf, VW
  Polo and Opel Corsa with Berlin plates for today. L switches them together with the trams. You
  can see the seats through the windows and the drivers of the moving ones, and at dusk those
  have their lights on. Traffic follows the main roads, stops at the mapped traffic lights and
  for you.
  Tatra T6A2 trams with a B6A2 trailer run the real lines with their numbers and destinations
  on the blinds, in BVG yellow with a single-arm pantograph on today's lines and in the BVB's
  orange and cream with a scissor pantograph on those of 1984. You can see the driver and the
  passengers through the windows, and at dusk the interior lights come on. The lines are
  today's BVG lines (M6, M8, 16 and 18, on a matrix display) or, press L, the BVB network of October 1984 (11, 11E, 18 and 18E past the estate on Bruno-Leuschner-Straße, 12
  and 14 on Lea-Grundig-Straße). On Bruno-Leuschner-Straße one comes about every
  minute each way. They follow each line's route through the junctions, bend through the
  curves, stop at the stops, ring their bells, keep their distance where lines share a track and
  give way at junctions. The timetable plates at the stops list the lines that call there. The
  pedestrian lights show the Ampelmännchen.
- **Courtyards**: playgrounds where OSM has them (rocket climbing frame, sandbox, swings, seesaw),
  carpet-beating racks (and someone using them), laundry poles, ping-pong tables, bin shelters,
  hexagonal Waschbeton planters, mushroom lamps, benches and bottle banks at their mapped spots.
- **Around it**: the real high-rises further out, as plain blocks to 3 km from where you are
  (2.2 km on the Quest), the Fernsehturm and the Klingenberg power station chimneys with
  brown-coal smoke, each on its true bearing from wherever you stand.
- **Time of day**: autumn afternoon, grey morning, dusk and night, blended smoothly.
  Sodium and mercury lamps, lit windows across the whole estate, stars.

### 1984 vs. today's map

The layout is today's OpenStreetMap, dressed as 1984. Street signs use the GDR names where
OSM records them as `old_name` (Bruno-Leuschner-Straße, Otto-Buchwitz-Straße), and
Landsberger Allee is shown as Leninallee. Buildings that went up after 1990 are still there,
so the large supermarkets become Kaufhallen (one per neighbourhood) and the other shops get
HO signs. The
trams are ahead of their time as well: the T6A2 and B6A2 only came to Berlin from 1988. The
Fernsehturm and the chimneys are drawn about 1.5 times their true angular size; true to
scale they would be a few pixels wide.

The 1984 tram lines and their termini are from the
[Berliner Linienchronik](https://www.berliner-linienchronik.de/strassenbahn-ost-1984.html)
(timetable from 1 April 1984) and, for the peak-hour lines 11E and 18E,
[berlin-straba.de](https://berlin-straba.de/geschichte/1980-1989.html). They run over today's
tracks. The track along Leninallee east of Bruno-Leuschner-Straße to the Marzahn depot only
opened on 1 April 1985, so in 1984 no tram runs there. Today's lines come from the OpenStreetMap
route relations. Both networks run trams much more often than the real timetables (every 10 to
20 minutes), so that one is nearly always in sight.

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
- **Phone or tablet:** tap to start. A stick at the bottom left walks: it moves to wherever your
  left thumb comes down, and pushing past its ring hurries. Drag on the right half of the screen
  to look around. The Ton button switches the sound on and off.
- **Emulated Quest 2 (dev server only):** `https://localhost:5173/?emulate` loads Meta's IWER
  runtime with its DevUI.

## Controls

| Input                  | Action                                          |
| ---------------------- | ----------------------------------------------- |
| Mouse / WASD           | Look / walk (Shift: hurry)                      |
| F or the button        | Fly / land                                      |
| Space / C (or E / Q)   | Flying: climb / sink; W flies where you look    |
| Mouse wheel            | Flying: speed ×0.25 … ×4                        |
| T or the button        | Next time of day                                |
| M                      | Sound on/off                                    |
| L or the button        | Trams and cars: today or 1984                   |
| V or the button        | Fullscreen on / off (only on devices without VR) |
| Left stick (Quest)     | Walk; flying: fly where you look (grip or stick click: faster) |
| Right stick            | Snap turn 30°; flying: up / down climbs and sinks |
| Right stick click      | Fly / land                                      |
| A / X                  | Next time of day                                |
| B / Y                  | Sound on/off                                    |

### Flying

Flying keeps the walls: you can't pass through a building, only over it. Sink onto a roof and
you land on it. Switch flying off there and you walk around the roof between the machine rooms,
and its edge stops you. Switch it off in mid-air and you glide down to whatever is below. You
can fly up to 160 m high and 1.4 km (1.1 km on the Quest) from the start; you can walk 1 km
(820 m) out. Higher up the shadows
reach further and the far skyline fades into the haze. On a phone, the Fliegen button
switches flying on and off, and the view direction steers the height.

## URL parameters

| Parameter            | Effect                                                         |
| -------------------- | -------------------------------------------------------------- |
| `tod=0..3`           | Start at afternoon, grey morning, dusk or night                |
| `pos=x,z&yaw=&pitch=`| Start position (metres) and view direction (degrees)           |
| `fly=40`             | Start flying, this many metres above the ground                |
| `quality=low/high`   | Force the Quest profile (2k shadows, fewer tufts) or full quality |
| `fps`                | Frame rate, draw calls and triangles in the corner             |
| `lines=1984`         | Start with the trams and cars of 1984 instead of today's       |
| `walk=2.25`          | Walking speed in m/s (default 2.25, in VR 2.4)                 |
| `run=6.3`            | Speed when you hurry (Shift, grip), in m/s (default 6.3, in VR 4.8) |

The Quest browser gets the low profile automatically. `walk` and `run` apply in VR too, for
example `?walk=1.6&run=3.2` for gentler speeds in the headset.

## How it is built

| File              | What it does                                                                 |
| ----------------- | ---------------------------------------------------------------------------- |
| `data/map.json`   | The map: OSM data in metres around the start point (built by `tools/osm-build.mjs`) |
| `world.js`        | Builds the scene from the map around wherever you are (roads, surfaces, buildings, furniture, trees), and the traffic, trams and skyline |
| `plattenbau.js`   | WBS 70 generator that wraps any footprint: bays, panels with reveals, loggias, entrances, roof |
| `houses.js`       | Village houses with pitched roofs, garage rows, sheds, single-storey shops |
| `roads.js`        | Road and path ribbons, kerbs, lane markings, zebra crossings, tram tracks   |
| `geo.js`          | Polygon and polyline helpers, paths for vehicles, chaining of OSM ways      |
| `windows.js`      | Instanced window frames and the interior-mapping glass shader (one draw call for all glass) |
| `textures.js`     | Canvas painters for every texture, normal maps from height fields            |
| `props.js`        | Lamps, benches, playgrounds, carpet racks, bins, post boxes, fences …       |
| `vegetation.js`   | Procedural trees (linden, maple, birch, poplar, shrubs) and grass tufts      |
| `vehicles.js`     | The cars as instanced meshes, traffic, the trams' driving and their routes |
| `cars.js`         | The six car models, near and far versions, and their paint |
| `tatra.js`        | The Tatra T6A2 and B6A2: body shell, interior, bogies, pantographs, the two liveries |
| `tramlines.js`    | The two tram networks: the 1984 lines and today's (from the map), routed through the scene |
| `landmarks.js`    | Far blocks from OSM footprints, Fernsehturm, chimneys and smoke              |
| `sky.js`          | Sky dome, time-of-day presets, sun shadows that follow you, PMREM lighting   |
| `player.js`       | Desktop, touch and XR walking and flying; collisions with wall heights, roofs you can stand on |
| `audio.js`        | Wind, city hum, sparrows, two-stroke engines, tram, carpet beating, footsteps |

Detail falls off with distance from wherever you are. Buildings within about 230 m (160 m on
the Quest) have real window openings, frames and sills. Out to 620 m (450 m) the windows are
painted onto the panels by the same shader, and roads and areas reach 790 m. Beyond that, the
real high-rises stand as simple textured blocks (one instanced mesh for all of them). Static
geometry is merged per material, and the heavy facade materials are split into 200 m chunks
so shadows and the view frustum can cull them. Windows, trees, cars, sleepers, antennas and
loggia clutter are instanced.

All of that is one area, built around a point. When you are 130 m (100 m) from the middle of
it, `world.js` builds the next area around where you are heading, about 5 ms (3 ms) per frame,
sends its meshes to the GPU a few at a time, and swaps it in while you are still well inside
the old one: a rebuild takes a few seconds and you don't see it happen. Buildings are kept from
one area to the next and only rebuilt when they come closer than 230 m or go further; whatever
is placed at random (trees, cars, laundry, playground gear) is seeded by its position, so it
comes out the same in every build. Traffic, the trams and the skyline are built once for the
whole map.

## Another place

The map is built offline and shipped as `src/data/map.json`. To rebuild it, or to start
somewhere else:

```sh
node tools/osm-fetch.mjs 52.5476 13.5639   # downloads from Overpass into tools/osm-cache/ (map and tram routes)
node tools/osm-build.mjs                    # writes src/data/map.json
```

Add `--refresh` to the fetch to download again. How far out the map reaches is set in
`tools/osm-radii.mjs` (buildings 2.3 km, roads and areas 2.6 km, tracks 3.8 km, far high-rises
4.5 km). The queries are large; the fetch tries the public Overpass servers in turn when one is
busy (set `OVERPASS` to use one of your choice). The generators expect a Plattenbau area, but
anything with buildings, roads and trees will build.

The 1984 tram lines in `src/tramlines.js` are written for this place. Elsewhere only today's
lines run, from the route relations the fetch downloads.

## Screenshots without a browser window

`tools/` has four small Playwright scripts that use a system Chromium (set `CHROME`):

```sh
CHROME=$(command -v chromium) node tools/shot.mjs "https://localhost:5173/?tod=2" out.png
CHROME=$(command -v chromium) node tools/views.mjs "https://localhost:5173/" view- '[[0,0,0,6,0],[-125,48,96,3,3]]'
CHROME=$(command -v chromium) node tools/xrtest.mjs "https://localhost:5173/?emulate=headless" xr.png
CHROME=$(command -v chromium) ANGLE=vulkan node tools/screencast.mjs "https://localhost:5173/" demo
```

`screencast.mjs` records the screencasts above: `demo` or `three-blocks`. It flies the camera
along the shot's keyframes (`SHOTS` at the top of the script) and steps the app's clock by
exactly 1/30 s per frame, so the video is smooth however slowly the frames render. It writes
`media/<shot>.mp4` and the animated `media/<shot>.webp` preview, and needs `ffmpeg` and
`img2webp` (from libwebp; on NixOS, `nix shell nixpkgs#libwebp`).
`ANGLE=vulkan` renders on the GPU (about 8 minutes). Without it, SwiftShader renders on the
CPU, which works anywhere but takes much longer. `FPS=6` renders a quick draft for checking
the camera path.
