// Downloads the OpenStreetMap data for the scene from the Overpass API into tools/osm-cache/.
// Map data © OpenStreetMap contributors, available under the Open Database Licence (ODbL).
//   node tools/osm-fetch.mjs [lat] [lon] [--refresh]
import fs from 'node:fs';
import path from 'node:path';
import { R } from './osm-radii.mjs';

const [lat = 52.547564346180415, lon = 13.563898112999594] = process.argv.slice(2).filter((a) => !a.startsWith('--')).map(Number);
const dir = path.join(path.dirname(new URL(import.meta.url).pathname), 'osm-cache');
fs.mkdirSync(dir, { recursive: true });
const A = (r) => `(around:${r},${lat},${lon})`;

// three queries instead of one big one, so each stays within what the Overpass servers allow
const buildings = `[out:json][timeout:300][maxsize:1073741824];
(
  way["building"]${A(R.buildings)};
  relation["building"]${A(R.buildings)};
  way["barrier"]${A(R.buildings)};
);
out body geom;`;

const ground = `[out:json][timeout:300][maxsize:1073741824];
(
  way["highway"]${A(R.ground)};
  way["railway"]${A(R.rails)};
  way["public_transport"]${A(R.ground)};
  way["landuse"]${A(R.ground)};
  relation["landuse"]${A(R.ground)};
  way["leisure"]${A(R.ground)};
  relation["leisure"]${A(R.ground)};
  way["amenity"]${A(R.ground)};
  way["natural"]${A(R.ground)};
  relation["natural"]${A(R.ground)};
  way["water"]${A(R.ground)};
);
out body geom;`;

const nodes = `[out:json][timeout:300][maxsize:1073741824];
(
  node["railway"]${A(R.rails)};
  node["public_transport"]${A(R.ground)};
  node["highway"]${A(R.ground)};
  node["natural"="tree"]${A(R.trees)};
  node["entrance"]${A(R.buildings)};
  node["amenity"]${A(R.buildings)};
  node["leisure"]${A(R.buildings)};
  node["shop"]${A(R.buildings)};
  node["playground"]${A(R.buildings)};
);
out body;`;

const far = `[out:json][timeout:300];
(
  way["building"]["building:levels"~"^([4-9]|[1-9][0-9])$"]${A(R.far)};
);
out tags geom;`;

// today's tram lines: route relations (line number, termini, stops and tracks in order) and
// the stop positions they list, so the trams can carry real numbers and destinations
const routes = `[out:json][timeout:300];
relation["type"="route"]["route"="tram"]${A(R.routes)}->.r;
.r out body;
node(r.r)->.n;
.n out body;
way(r.r)->.w;
.w out ids geom;`;

// public Overpass servers, tried in turn when one is busy (set OVERPASS to use just one)
const SERVERS = process.env.OVERPASS ? [process.env.OVERPASS] : [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
];

async function query(name, q) {
  const file = path.join(dir, name + '.json');
  if (fs.existsSync(file) && !process.argv.includes('--refresh')) { console.log(name, 'cached'); return; }
  for (let attempt = 1; attempt <= 3 * SERVERS.length; attempt++) {
    const server = SERVERS[(attempt - 1) % SERVERS.length];
    console.log('fetching', name, 'from', new URL(server).host, attempt > 1 ? `(attempt ${attempt})` : '', '…');
    try {
      const res = await fetch(server, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': 'plattenbau-sim/0.1 (three.js WebXR scene builder)' },
        body: 'data=' + encodeURIComponent(q),
      });
      const txt = res.ok ? await res.text() : '';
      // a busy or broken server can answer 200 with an error page or remark instead of the data
      if (res.ok && txt.trimStart().startsWith('{') && txt.includes('"elements"') && !/"remark":\s*"runtime error/.test(txt.slice(-2000))) {
        fs.writeFileSync(file, txt);
        console.log(name, (txt.length / 1e6).toFixed(1), 'MB');
        return;
      }
      console.log(name, res.ok ? 'server ran out of time or memory' : 'HTTP ' + res.status);
    } catch (e) {
      console.log(name, e.message);
    }
    await new Promise((r) => setTimeout(r, 15000));
  }
  throw new Error(name + ': no Overpass server would answer');
}

await query('buildings', buildings);
await query('ground', ground);
await query('nodes', nodes);
await query('far', far);
await query('routes', routes);
fs.writeFileSync(path.join(dir, 'origin.json'), JSON.stringify({ lat, lon }));
