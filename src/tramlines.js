import { Path } from './geo.js';
import { Tram, aroundStart, tramStops } from './vehicles.js';

// The tram lines the trams run, in two networks you can switch between: East Berlin's BVB lines
// of October 1984 and today's BVG lines.
//
// Today's lines come from the OpenStreetMap route relations (map.json `lines`, built by
// tools/osm-build.mjs): each has its tracks in travel order, so the trams follow them exactly.
//
// The 1984 lines are from the Berliner Linienchronik, timetable valid from 1 April 1984 (no
// changes in Marzahn until December), https://www.berliner-linienchronik.de/strassenbahn-ost-1984.html
// and the 11E/18E peak-hour lines from https://berlin-straba.de/geschichte/1980-1989.html.
// Each is given by the stations it passes in the scene (today's stop names, in its direction
// of travel) and its two termini as on the destination blinds. Its route is a route of today
// that passes those stations in that order, or two of them joined at a station they share
// (line 11 ran like today's M8 up to Jan-Petersen-Straße and like the M6 from there). Leninallee east of Bruno-Leuschner-Straße to the
// Marzahn depot (today Landsberger Allee to Blumberger Damm) only opened on 1 April 1985, so
// in 1984 no line runs there.
//
// `every`: seconds between trams in each direction. Real headways were longer (10 to 20
// minutes); these are shortened so that one is nearly always in sight.

const ESTATE = ['Alt-Marzahn', 'Jan-Petersen-Straße', 'Freizeitforum Marzahn'];
const LEA_GRUNDIG = ['Max-Herrmann-Straße', 'Bürgerpark Marzahn', 'Freizeitforum Marzahn'];
const HENNECKE_SOUTH = ['Max-Herrmann-Straße', 'Bürgerpark Marzahn', 'Jan-Petersen-Straße', 'Alt-Marzahn'];

export const LINES_1984 = [
  // Allee der Kosmonauten – Bruno-Leuschner-Str. – Marzahner Promenade – Leninallee
  { ref: '11', stations: ESTATE, to: 'Stadion der Weltjugend', from: 'Biesdorf, Elisabethstr.', every: 200 },
  { ref: '11E', stations: ESTATE, to: 'Leninallee/Dimitroffstr.', from: 'Biesdorf, Elisabethstr.', every: 400 },
  // Henneckestr. – Lea-Grundig-Str. – Bruno-Leuschner-Str. – Allee der Kosmonauten
  { ref: '18', stations: HENNECKE_SOUTH, to: 'Stadion der Weltjugend', from: 'Marzahn, Henneckestr.', every: 200 },
  { ref: '18E', stations: HENNECKE_SOUTH, to: 'Leninallee/Dimitroffstr.', from: 'Marzahn, Henneckestr.', every: 400 },
  // Henneckestr. – Lea-Grundig-Str. – Marzahner Promenade – Leninallee
  { ref: '12', stations: LEA_GRUNDIG, to: 'Bf. Frankfurter Allee', from: 'Marzahn, Henneckestr.', every: 450 },
  { ref: '14', stations: LEA_GRUNDIG, to: 'Leninallee/Dimitroffstr.', from: 'Marzahn, Henneckestr.', every: 450 },
];

// today: seconds between trams per line (M6 and M8 share Raoul-Wallenberg-Straße)
const EVERY_TODAY = { M6: 120, M8: 120, 16: 400, 18: 400 };

/** Names of the stations a path passes, in order (one entry per station). */
export function stationsOn(P, nodes) {
  const hits = nodes.map(([x, z, n]) => ({ n, q: P.project(x, z) })).filter((h) => h.q.d < 4.5).sort((a, b) => a.q.s - b.q.s);
  const out = [];
  for (const h of hits) if (out[out.length - 1] !== h.n) out.push(h.n);
  return out;
}

/** A's track up to the station, B's from there on, if both pass it on the same track the same way. */
function splice(A, B, station, nodes) {
  for (const [x, z, n] of nodes) {
    if (n !== station) continue;
    const qa = A.project(x, z), qb = B.project(x, z);
    if (qa.d > 4.5 || qb.d > 4.5) continue;
    const [ax, az] = A.point(qa.s), [bx, bz] = B.point(qb.s), ta = A.tangent(qa.s), tb = B.tangent(qb.s);
    if (Math.hypot(ax - bx, az - bz) > 1 || ta[0] * tb[0] + ta[1] * tb[1] < 0.9) continue;
    const pts = A.pts.filter((_, i) => A.cum[i] < qa.s);
    pts.push([ax, az]);
    for (let i = 0; i < B.pts.length; i++) if (B.cum[i] > qb.s) pts.push(B.pts[i]);
    return new Path(pts);
  }
  return null;
}

const pairsOf = (flat) => { const o = []; for (let i = 0; i < flat.length; i += 2) o.push([flat[i], flat[i + 1]]); return o; };
const same = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
/** Does `seq` appear in `list` in order (not necessarily next to each other)? */
const inOrder = (seq, list) => { let i = 0; for (const n of list) if (n === seq[i]) i++; return i === seq.length; };

/**
 * The services of one network: [{ ref, paths: [out, back], dest: [[...], [...]], every }], where
 * dest lists the destinations shown on each path (short workings give a line more than one;
 * successive trams take turns).
 * lines: map.json lines; nodes: tram stop nodes [x, z, name]; loops: tramLoops() result (more
 * paths to route the 1984 lines on); reach: where trams turn round.
 */
export function tramServices(era, { lines, nodes, loops, reach }) {
  const today = lines.map((l) => {
    const path = new Path(aroundStart(pairsOf(l.p), reach));
    return { ...l, path, stations: stationsOn(path, nodes) };
  }).filter((l) => l.stations.length);
  if (era === 'today') {
    // group each line's relations by the way they run through the scene, then pair the ways
    const services = [];
    for (const ref of [...new Set(today.map((l) => l.ref))]) {
      const groups = [];
      for (const l of today.filter((t) => t.ref === ref)) {
        const g = groups.find((x) => same(x.stations, l.stations));
        if (g) { if (!g.dest.includes(l.to)) g.dest.push(l.to); } else groups.push({ stations: l.stations, path: l.path, dest: [l.to] });
      }
      for (const g of groups) {
        if (g.paired) continue;
        const o = groups.find((x) => x !== g && !x.paired && same(x.stations, g.stations.slice().reverse()));
        if (!o) continue;
        g.paired = o.paired = true;
        services.push({ ref, paths: [g.path, o.path], dest: [g.dest, o.dest], every: EVERY_TODAY[ref] ?? 400 });
      }
    }
    return services;
  }
  // 1984: route each line over a path that passes its stations in order; prefer real routes of
  // today's lines, then the track loops, and the one with the fewest other stations
  const pool = [
    ...today.map((l) => ({ path: l.path, stations: l.stations, rank: 0 })),
    ...loops.flatMap(({ out, back }) => [out, back]).map((p) => ({ path: p, stations: stationsOn(p, nodes), rank: 1 })),
  ];
  const single = (seq) => pool.filter((c) => inOrder(seq, c.stations))
    .sort((a, b) => a.rank - b.rank || a.stations.length - b.stations.length)[0]?.path;
  const find = (seq) => {
    const one = single(seq);
    if (one && pool.find((c) => c.path === one).rank === 0) return one;
    // two of today's routes joined at a station both pass on the same track, the same way
    for (let k = 1; k < seq.length - 1; k++) {
      for (const A of pool.filter((c) => c.rank === 0 && inOrder(seq.slice(0, k + 1), c.stations))) {
        for (const B of pool.filter((c) => c.rank === 0 && c !== A && inOrder(seq.slice(k), c.stations))) {
          const joined = splice(A.path, B.path, seq[k], nodes);
          if (joined) return joined;
        }
      }
    }
    return one;
  };
  const services = [];
  for (const L of LINES_1984) {
    const out = find(L.stations), back = find(L.stations.slice().reverse());
    if (out && back) services.push({ ref: L.ref, paths: [out, back], dest: [[L.to], [L.from]], every: L.every });
    else console.warn('no route through the scene for line', L.ref);
  }
  return services;
}

/**
 * The trams of a network. Lines that share a route (11 and 11E, 12 and 14) are spaced
 * together, their trams interleaved round the loop, so no two start on top of each other.
 * cells(service, k): the sign atlas cells of a service's k-th tram, one per path.
 */
export function buildTrams(services, nodes, cells = () => null) {
  const groups = new Map();
  for (const sv of services) {
    if (!groups.has(sv.paths[0])) groups.set(sv.paths[0], []);
    groups.get(sv.paths[0]).push(sv);
  }
  const trams = [];
  for (const group of groups.values()) {
    const paths = group[0].paths;
    const stops = tramStops(paths, nodes);
    const loop = paths[0].length + paths[1].length;
    // rough round trip: cruising, plus braking, dwelling and pulling away at each stop
    const roundTrip = loop / 10 + (stops[0].length + stops[1].length) * 30;
    const slots = group.flatMap((sv) => {
      const n = Math.max(1, Math.round(roundTrip / sv.every));
      return Array.from({ length: n }, (_, k) => ({ sv, k, f: (k + 0.5) / n }));
    }).sort((a, b) => a.f - b.f);
    slots.forEach(({ sv, k }, j) => {
      const tram = new Tram({ paths, stops, at: ((j + 0.5) / slots.length) * loop, signs: cells(sv, k) });
      tram.ref = sv.ref;
      trams.push(tram);
    });
  }
  return trams;
}
