// Converts the cached Overpass downloads into the compact map file the app loads.
// Coordinates become metres around the origin: x east, z south (three.js: north is -z).
// Map data © OpenStreetMap contributors, Open Database Licence (ODbL).
//   node tools/osm-build.mjs
import fs from 'node:fs';
import path from 'node:path';
import { R } from './osm-radii.mjs';

const here = path.dirname(new URL(import.meta.url).pathname);
const cache = path.join(here, 'osm-cache');
const out = path.join(here, '..', 'src', 'data', 'map.json');
const { lat: lat0, lon: lon0 } = JSON.parse(fs.readFileSync(path.join(cache, 'origin.json'), 'utf8'));
const read = (name) => JSON.parse(fs.readFileSync(path.join(cache, name + '.json'), 'utf8')).elements;
const near = [...read('buildings'), ...read('ground'), ...read('nodes')];
const far = JSON.parse(fs.readFileSync(path.join(cache, 'far.json'), 'utf8')).elements;

// metres per degree at this latitude (WGS84 series)
const phi = (lat0 * Math.PI) / 180;
const mLat = 111132.92 - 559.82 * Math.cos(2 * phi) + 1.175 * Math.cos(4 * phi);
const mLon = 111412.84 * Math.cos(phi) - 93.5 * Math.cos(3 * phi);
const r1 = (v) => Math.round(v * 10) / 10;
const XY = (p) => [r1((p.lon - lon0) * mLon), r1(-(p.lat - lat0) * mLat)];

const flat = (pts) => pts.flat();
// platforms: which stops they belong to, and whether OSM says they have a shelter
const platformOf = (t) => ({
  pt: t.tram === 'yes' ? 'tram' : t.bus === 'yes' ? 'bus' : t.railway === 'platform' ? 'rail' : 'bus',
  sh: t.shelter === 'yes' ? 1 : t.shelter === 'no' ? 0 : undefined,
});
const near1 = (pts, r) => pts.some(([x, z]) => Math.hypot(x, z) < r);
const closed = (pts) => pts.length > 3 && pts[0][0] === pts[pts.length - 1][0] && pts[0][1] === pts[pts.length - 1][1];
const open = (pts) => (closed(pts) ? pts.slice(0, -1) : pts);

/** Join way geometries into closed rings (for multipolygon relations). */
function rings(members) {
  const segs = members.filter((m) => m.geometry && (m.role === 'outer' || m.role === '')).map((m) => m.geometry.map(XY));
  const result = [];
  const key = (p) => p[0] + ',' + p[1];
  while (segs.length) {
    let ring = segs.shift();
    let grown = true;
    while (key(ring[0]) !== key(ring[ring.length - 1]) && grown) {
      grown = false;
      for (let i = 0; i < segs.length; i++) {
        const s = segs[i];
        const end = key(ring[ring.length - 1]);
        if (key(s[0]) === end) ring = ring.concat(s.slice(1));
        else if (key(s[s.length - 1]) === end) ring = ring.concat(s.slice().reverse().slice(1));
        else continue;
        segs.splice(i, 1);
        grown = true;
        break;
      }
    }
    if (ring.length > 3) result.push(ring);
  }
  return result;
}

const num = (v) => {
  const n = parseFloat(v);
  return Number.isFinite(n) ? n : undefined;
};

const data = {
  origin: { lat: lat0, lon: lon0 },
  attribution: '© OpenStreetMap contributors (ODbL)',
  buildings: [], entrances: [], roads: [], rails: [], areas: [], barriers: [],
  nodes: { tree: [], lamp: [], bench: [], waste: [], bike: [], recycling: [], post: [], bus: [], tram: [], signal: [], crossing: [], playground: [], shop: [] },
  far: [],
  lines: [],
};

// ------------------------------------------------------------------------------ ways
const AREA_KIND = (t) => {
  if (t.amenity === 'parking' && t.parking !== 'underground' && t.parking !== 'multi-storey') return 'parking';
  if (t.leisure === 'playground') return 'playground';
  if (t.leisure === 'pitch') return 'pitch';
  if (t.leisure === 'track') return 'pitch';
  if (t.natural === 'wood' || t.landuse === 'forest') return 'wood';
  if (t.natural === 'scrub' || t.natural === 'heath') return 'scrub';
  if (t.natural === 'water' || t.water) return 'water';
  if (t.natural === 'sand' || t.leisure === 'sandpit') return 'sand';
  if (t.amenity === 'school' || t.amenity === 'kindergarten') return 'school';
  if (t.landuse === 'allotments') return 'allotments';
  if (t.leisure === 'garden' || t.landuse === 'garden') return 'garden';
  if (t.railway === 'platform' || t.public_transport === 'platform' || t.highway === 'platform') return 'platform';
  if (t.highway === 'pedestrian' || t.place === 'square' || (t.area === 'yes' && t.highway)) return 'paved';
  if (t.leisure === 'park' || t.landuse === 'grass' || t.natural === 'grassland' || t.landuse === 'meadow' || t.landuse === 'village_green' || t.landuse === 'recreation_ground') return 'grass';
  return null;
};

for (const e of near) {
  const t = e.tags || {};
  if (e.type === 'way' && e.geometry) {
    const pts = e.geometry.map(XY);
    if (t.building && t.building !== 'no' && closed(pts)) {
      if (!near1(pts, R.buildings)) continue;
      if (t.location === 'underground' || t.building === 'construction') continue;
      data.buildings.push({
        p: flat(open(pts)), t: t.building, lv: num(t['building:levels']), rlv: num(t['roof:levels']), h: num(t.height),
        minLv: num(t['building:min_level']), roof: t['roof:shape'], nr: t['addr:housenumber'], st: t['addr:street'],
        name: t.name, use: t.amenity || t.shop || undefined,
      });
      continue;
    }
    const areaHighway = closed(pts) && (t.area === 'yes' || t.highway === 'pedestrian' || t.highway === 'platform');
    if (t.highway && !areaHighway) {
      if (!near1(pts, R.ground) || t.tunnel === 'yes' || t.highway === 'proposed' || t.highway === 'construction') continue;
      data.roads.push({
        p: flat(pts), t: t.highway, n: t.name, o: t.old_name, l: num(t.lanes), ow: t.oneway === 'yes' ? 1 : t.oneway === '-1' ? -1 : 0,
        w: num(t.width), f: t.footway, svc: t.service, sf: t.surface, br: t.bridge === 'yes' ? 1 : undefined,
        dc: t.dual_carriageway === 'yes' ? 1 : undefined, pk: t['parking:right'] || t['parking:both'] || t['parking:left'] ? 1 : undefined,
        ...(t.highway === 'platform' ? platformOf(t) : {}),
      });
      continue;
    }
    // tram and train platforms drawn as a line along the track (as a walkway, like bus platforms)
    if ((t.railway === 'platform' || t.public_transport === 'platform') && !closed(pts)) {
      if (!near1(pts, R.ground)) continue;
      data.roads.push({ p: flat(pts), t: 'platform', n: t.name, ...platformOf(t) });
      continue;
    }
    if (t.railway && ['tram', 'light_rail', 'rail', 'subway'].includes(t.railway)) {
      if (!near1(pts, R.rails)) continue;
      data.rails.push({ p: flat(pts), t: t.railway, tn: t.tunnel === 'yes' ? 1 : undefined });
      continue;
    }
    const kind = AREA_KIND(t);
    if (kind && closed(pts)) {
      if (!near1(pts, R.ground)) continue;
      data.areas.push({ p: flat(open(pts)), k: kind, o: t.orientation, sp: t.sport, sf: t.surface });
      continue;
    }
    if (t.barrier && ['fence', 'wall', 'hedge', 'kerb', 'retaining_wall', 'guard_rail', 'handrail'].includes(t.barrier)) {
      if (!near1(pts, R.buildings)) continue;
      data.barriers.push({ p: flat(pts), k: t.barrier, m: t.fence_type });
    }
  } else if (e.type === 'relation' && e.members) {
    const kind = t.building ? 'building' : AREA_KIND(t);
    if (!kind) continue;
    for (const ring of rings(e.members)) {
      if (!near1(ring, kind === 'building' ? R.buildings : R.ground)) continue;
      if (kind === 'building') data.buildings.push({ p: flat(open(ring)), t: t.building, lv: num(t['building:levels']), h: num(t.height), roof: t['roof:shape'], nr: t['addr:housenumber'], st: t['addr:street'], name: t.name });
      else data.areas.push({ p: flat(open(ring)), k: kind, sp: t.sport });
    }
  } else if (e.type === 'node') {
    const [x, z] = XY(e);
    if (Math.hypot(x, z) > R.rails) continue;
    const N = data.nodes;
    if (t.entrance) data.entrances.push([x, z, t['addr:housenumber'] ?? null, t['addr:street'] ?? null]);
    if (t.natural === 'tree') N.tree.push([x, z, t.leaf_type === 'needleleaved' ? 1 : 0]);
    else if (t.highway === 'street_lamp') N.lamp.push([x, z]);
    else if (t.highway === 'traffic_signals') N.signal.push([x, z]);
    else if (t.highway === 'crossing' || t.railway === 'crossing') N.crossing.push([x, z, t.crossing ?? t['crossing:markings'] ?? '', t.crossing_ref ?? '']);
    // the last field: 1 if it is the stop position on the carriageway, not the stop beside it
    else if (t.highway === 'bus_stop') N.bus.push([x, z, t.name ?? '', t.shelter === 'yes' ? 1 : 0, t.public_transport === 'stop_position' ? 1 : 0]);
    else if (t.railway === 'tram_stop') N.tram.push([x, z, t.name ?? '']);
    else if (t.amenity === 'bench' || t.leisure === 'picnic_table') N.bench.push([x, z, num(t.direction) ?? null]);
    else if (t.amenity === 'waste_basket') N.waste.push([x, z]);
    else if (t.amenity === 'bicycle_parking') N.bike.push([x, z]);
    else if (t.amenity === 'recycling') N.recycling.push([x, z]);
    else if (t.amenity === 'post_box') N.post.push([x, z]);
    else if (t.playground) N.playground.push([x, z, t.playground]);
    else if (t.shop) N.shop.push([x, z, t.shop, t.name ?? '']);
  }
}

// ------------------------------------------------------------------------------ far ring
/** Minimum-area bounding rectangle (rotating the hull edges). */
function minRect(pts) {
  const P = pts.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower = [], upper = [];
  for (const p of P) { while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop(); lower.push(p); }
  for (const p of P.reverse()) { while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop(); upper.push(p); }
  const hull = lower.slice(0, -1).concat(upper.slice(0, -1));
  let best = null;
  for (let i = 0; i < hull.length; i++) {
    const a = hull[i], b = hull[(i + 1) % hull.length];
    const ang = Math.atan2(b[1] - a[1], b[0] - a[0]);
    const c = Math.cos(ang), s = Math.sin(ang);
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (const [x, z] of hull) {
      const u = x * c + z * s, v = -x * s + z * c;
      x0 = Math.min(x0, u); x1 = Math.max(x1, u); z0 = Math.min(z0, v); z1 = Math.max(z1, v);
    }
    const area = (x1 - x0) * (z1 - z0);
    if (!best || area < best.area) {
      const cu = (x0 + x1) / 2, cv = (z0 + z1) / 2;
      best = { area, cx: cu * c - cv * s, cz: cu * s + cv * c, len: x1 - x0, wid: z1 - z0, ang };
    }
  }
  return best;
}
for (const e of far) {
  if (!e.geometry) continue;
  const pts = open(e.geometry.map(XY));
  if (pts.length < 3) continue;
  const r = minRect(pts);
  if (!r || r.len < 4) continue;
  const lv = num(e.tags?.['building:levels']) ?? 5;
  data.far.push([r1(r.cx), r1(r.cz), r1(r.len), r1(r.wid), Math.round(r.ang * 1000) / 1000, lv]);
}

// ------------------------------------------------------------------------------ tram lines
// Today's tram lines from the route relations: line number, termini, colour and the tracks in
// the order the tram runs them, kept where they pass within KEEP_LINES of the origin.
const KEEP_LINES = R.rails;
const routesFile = path.join(cache, 'routes.json');
if (fs.existsSync(routesFile)) {
  const els = JSON.parse(fs.readFileSync(routesFile, 'utf8')).elements;
  const geom = new Map(els.filter((e) => e.type === 'way' && e.geometry).map((w) => [w.id, w.geometry.map(XY)]));
  const d2 = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  for (const rel of els.filter((e) => e.type === 'relation')) {
    const segs = rel.members.filter((m) => m.type === 'way' && ['', 'forward', 'backward'].includes(m.role) && geom.has(m.ref)).map((m) => geom.get(m.ref).slice());
    if (!segs.length) continue;
    // join the member ways in order, each turned to run on from the one before
    let pts = segs[0];
    if (segs.length > 1) {
      const nx = segs[1], near = (p) => Math.min(d2(p, nx[0]), d2(p, nx[nx.length - 1]));
      if (near(pts[0]) < near(pts[pts.length - 1])) pts.reverse();
    }
    for (const s of segs.slice(1)) {
      const end = pts[pts.length - 1];
      if (d2(s[s.length - 1], end) < d2(s[0], end)) s.reverse();
      pts = pts.concat(s.slice(1));
    }
    // the stretch around its point nearest the origin, out to KEEP_LINES either way
    let k = 0;
    pts.forEach((p, j) => { if (Math.hypot(...p) < Math.hypot(...pts[k])) k = j; });
    if (Math.hypot(...pts[k]) > KEEP_LINES) continue;
    let a = k, b = k;
    while (a > 0 && Math.hypot(...pts[a]) < KEEP_LINES) a--;
    while (b < pts.length - 1 && Math.hypot(...pts[b]) < KEEP_LINES) b++;
    const t = rel.tags;
    data.lines.push({ ref: t.ref ?? '', from: t.from ?? '', to: t.to ?? '', colour: t.colour, p: flat(pts.slice(a, b + 1).map(([x, z]) => [r1(x), r1(z)])) });
  }
}

fs.mkdirSync(path.dirname(out), { recursive: true });
const json = JSON.stringify(data);
fs.writeFileSync(out, json);
const c = (k) => data[k].length;
console.log(`map.json ${(json.length / 1024).toFixed(0)} kB: ${c('buildings')} buildings, ${c('roads')} roads, ${c('rails')} rails, ${c('areas')} areas, ${c('barriers')} barriers, ${c('entrances')} entrances, ${data.nodes.tree.length} trees, ${data.nodes.lamp.length} lamps, ${c('far')} far blocks, ${c('lines')} tram lines`);
