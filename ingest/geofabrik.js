// Builds a Kerala venue file from the Geofabrik OpenStreetMap extract, without the Overpass API.
// Needs osmium-tool: Ubuntu/WSL `sudo apt install osmium-tool`, macOS `brew install osmium-tool`.
// Usage: npm run ingest:geofabrik              (downloads the extract once, then writes .tmp/kerala-osm.json)
//        npm run ingest:osm -- --file .tmp/kerala-osm.json
// Places are taken from amenity, shop, operator and brand tags. Toddy shops with none of those
// tags are still caught by the name match in the Overpass import, so run that too when it works.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const SOURCE = 'https://download.geofabrik.de/asia/india/kerala-latest.osm.pbf';
const dir = path.resolve('.tmp');
const pbf = path.join(dir, 'kerala-latest.osm.pbf');
const filtered = path.join(dir, 'kerala-venues.osm.pbf');
const lines = path.join(dir, 'kerala-venues.geojsonseq');
const out = path.join(dir, 'kerala-osm.json');
fs.mkdirSync(dir, { recursive: true });

try {
  execFileSync('osmium', ['--version'], { stdio: 'ignore' });
} catch {
  console.error('osmium is not installed. See the install line at the top of ingest/geofabrik.js.');
  process.exit(1);
}

if (!fs.existsSync(pbf)) {
  console.log('Downloading the Kerala extract from Geofabrik...');
  const res = await fetch(SOURCE);
  if (!res.ok) throw new Error(`Geofabrik returned ${res.status}`);
  fs.writeFileSync(pbf, Buffer.from(await res.arrayBuffer()));
}

// 1. Keep only the features that can be venues.
execFileSync('osmium', [
  'tags-filter', pbf,
  'nwr/amenity=bar,pub,cafe,biergarten,restaurant',
  'nwr/shop=alcohol,wine,beverages',
  'nwr/operator', 'nwr/brand',
  '-o', filtered, '--overwrite',
], { stdio: 'inherit' });

// 2. Export them as GeoJSON lines, with an id such as n123 or w456 on each feature.
execFileSync('osmium', ['export', filtered, '-f', 'geojsonseq', '--add-unique-id=type_id', '-o', lines, '--overwrite'], { stdio: 'inherit' });

// Average every coordinate in a geometry, so an area or line gets one point to sit on the map.
function centroid(coords) {
  let sx = 0, sy = 0, n = 0;
  const walk = (a) => {
    if (typeof a[0] === 'number') { sx += a[0]; sy += a[1]; n++; return; }
    a.forEach(walk);
  };
  walk(coords);
  return n ? { lon: sx / n, lat: sy / n } : null;
}

// 3. Turn each feature into an Overpass-style element that the existing import understands.
const elements = [];
for (const raw of fs.readFileSync(lines, 'utf8').split(/\r?\n/)) {
  const text = raw.replace(/^\x1e/, '').trim();
  if (!text) continue;
  const feature = JSON.parse(text);
  const { '@id': id = '', ...tags } = feature.properties || {};
  const kind = { n: 'node', w: 'way', r: 'relation' }[id[0]];
  if (!kind) continue;
  const element = { type: kind, id: Number(id.slice(1)), tags };
  if (feature.geometry?.type === 'Point') {
    element.lat = feature.geometry.coordinates[1];
    element.lon = feature.geometry.coordinates[0];
  } else {
    const c = centroid(feature.geometry?.coordinates || []);
    if (!c) continue;
    element.center = { lat: c.lat, lon: c.lon };
  }
  elements.push(element);
}

fs.writeFileSync(out, JSON.stringify({ elements }));
console.log(`Wrote ${elements.length} candidate places to ${out}.`);
console.log('Next: npm run ingest:osm -- --file .tmp/kerala-osm.json');
