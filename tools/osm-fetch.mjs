// Downloads the OpenStreetMap data for the scene from the Overpass API into tools/osm-cache/.
// Map data © OpenStreetMap contributors, available under the Open Database Licence (ODbL).
//   node tools/osm-fetch.mjs [lat] [lon] [--refresh]
import fs from 'node:fs';
import path from 'node:path';

const [lat = 52.547564346180415, lon = 13.563898112999594] = process.argv.slice(2).filter((a) => !a.startsWith('--')).map(Number);
const dir = path.join(path.dirname(new URL(import.meta.url).pathname), 'osm-cache');
fs.mkdirSync(dir, { recursive: true });
const A = (r) => `(around:${r},${lat},${lon})`;

const near = `[out:json][timeout:120];
(
  way["building"]${A(720)};
  relation["building"]${A(720)};
  way["highway"]${A(820)};
  way["railway"]${A(1200)};
  node["railway"]${A(1200)};
  node["public_transport"]${A(900)};
  way["public_transport"]${A(900)};
  way["landuse"]${A(820)};
  relation["landuse"]${A(820)};
  way["leisure"]${A(820)};
  relation["leisure"]${A(820)};
  way["amenity"]${A(820)};
  way["natural"]${A(820)};
  relation["natural"]${A(820)};
  way["barrier"]${A(720)};
  way["water"]${A(820)};
  node["natural"="tree"]${A(760)};
  node["highway"]${A(820)};
  node["entrance"]${A(720)};
  node["amenity"]${A(720)};
  node["leisure"]${A(720)};
  node["shop"]${A(720)};
  node["playground"]${A(720)};
);
out body geom;`;

const far = `[out:json][timeout:180];
(
  way["building"]["building:levels"~"^([4-9]|[1-9][0-9])$"]${A(3200)};
);
out tags geom;`;

// today's tram lines: route relations (line number, termini, stops and tracks in order) and
// the stop positions they list, so the trams can carry real numbers and destinations
const routes = `[out:json][timeout:120];
relation["type"="route"]["route"="tram"]${A(1500)}->.r;
.r out body;
node(r.r)->.n;
.n out body;
way(r.r)->.w;
.w out ids geom;`;

async function query(name, q) {
  const file = path.join(dir, name + '.json');
  if (fs.existsSync(file) && !process.argv.includes('--refresh')) { console.log(name, 'cached'); return; }
  for (let attempt = 1; attempt <= 4; attempt++) {
    console.log('fetching', name, attempt > 1 ? `(attempt ${attempt})` : '', '…');
    const res = await fetch('https://overpass-api.de/api/interpreter', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': 'plattenbau-sim/0.1 (three.js WebXR scene builder)' },
      body: 'data=' + encodeURIComponent(q),
    });
    if (res.ok) {
      const txt = await res.text();
      fs.writeFileSync(file, txt);
      console.log(name, (txt.length / 1e6).toFixed(1), 'MB');
      return;
    }
    console.log(name, 'HTTP', res.status, '- retrying in 30 s');
    await new Promise((r) => setTimeout(r, 30000));
  }
  throw new Error(name + ': Overpass kept failing');
}

await query('near', near);
await query('far', far);
await query('routes', routes);
fs.writeFileSync(path.join(dir, 'origin.json'), JSON.stringify({ lat, lon }));
