// Pulls Kerala venues from OpenStreetMap via the free Overpass API and writes them to D1.
// Usage: npm run ingest:osm                        (all Kerala, production D1)
//        npm run ingest:osm -- --local             (local dev D1)
//        npm run ingest:osm -- --file kerala.json  (use a saved Overpass response)
import fs from 'node:fs';
import { execute, sql } from './d1.js';
import { toRow } from '../src/classify.js';

const ENDPOINTS = ['https://overpass-api.de/api/interpreter', 'https://overpass.kumi.systems/api/interpreter'];
// BEVCO outlets are tagged in many ways in OSM: as shops, as named places, or only through
// operator/brand. Toddy shops are matched by name. Each branch must match a name, operator
// or brand that classify.js also recognises, so nothing is fetched that gets dropped later.
const QUERY = `[out:json][timeout:240];
area["ISO3166-2"="IN-KL"]->.kl;
(
  nwr["amenity"~"^(bar|pub|cafe|biergarten)$"](area.kl);
  nwr["shop"~"^(alcohol|wine|beverages)$"](area.kl);
  nwr["amenity"="restaurant"]["alcohol"="yes"](area.kl);
  nwr["name"~"bevco|beverages corporation|kerala state beverages|consumerfed",i](area.kl);
  nwr["operator"~"bevco|beverages corporation|kerala state beverages|consumerfed",i](area.kl);
  nwr["brand"~"bevco|beverages corporation|kerala state beverages|consumerfed",i](area.kl);
  nwr["name"~"toddy|kallu|kalu|shaap",i]["amenity"](area.kl);
  nwr["name"~"toddy|kallu|kalu|shaap",i]["shop"](area.kl);
);
out center tags;`;

async function fetchOverpass() {
  let lastErr;
  for (const url of ENDPOINTS) {
    try {
      const res = await fetch(url, {
        method: "POST",
        body: "data=" + encodeURIComponent(QUERY),
        headers: { "Content-Type": "application/x-www-form-urlencoded", "User-Agent": "kerala-venues/0.2 (contact: you@example.com)" },
      });
      const text = await res.text();
      // Overpass reports busy servers and query errors as XML or HTML, not JSON.
      if (!res.ok || text.trimStart().startsWith("<")) {
        const reason = (text.match(/<p>([^<]{0,200})/) || [])[1] || text.slice(0, 200);
        lastErr = new Error(url + " -> HTTP " + res.status + ": " + reason.trim());
        console.warn("Skipping " + url + ": " + lastErr.message);
        continue;
      }
      return JSON.parse(text);
    } catch (e) { lastErr = e; console.warn("Skipping " + url + ": " + e.message); }
  }
  throw lastErr;
}

const fileArg = process.argv.indexOf('--file');
const data = fileArg > -1 ? JSON.parse(fs.readFileSync(process.argv[fileArg + 1], 'utf8')) : await fetchOverpass();

// Overpass Turbo can export GeoJSON; convert it to the same element shape as raw Overpass JSON.
function centroidOf(coords) {
  let sx = 0, sy = 0, n = 0;
  const walk = (a) => { if (typeof a[0] === 'number') { sx += a[0]; sy += a[1]; n++; } else a.forEach(walk); };
  walk(coords);
  return n ? { lat: sy / n, lon: sx / n } : null;
}

function elementsOf(data) {
  if (!data.features) return data.elements || [];
  return data.features.flatMap((f) => {
    const { '@id': at = f.id || '', '@geometry': _geometry, ...tags } = f.properties || {};
    const m = /^(node|way|relation)\/(\d+)$/.exec(at);
    if (!m) return [];
    const el = { type: m[1], id: Number(m[2]), tags };
    if (f.geometry?.type === 'Point') {
      el.lat = f.geometry.coordinates[1];
      el.lon = f.geometry.coordinates[0];
    } else {
      const c = centroidOf(f.geometry?.coordinates || []);
      if (!c) return [];
      el.center = c;
    }
    return [el];
  });
}

const rows = [];
let skipped = 0;
for (const el of elementsOf(data)) {
  const r = toRow(el);
  if (r) rows.push(r); else skipped++;
}

const statements = rows.map((r) => `INSERT INTO venues (osm_id, name, name_ml, type, lat, lng, address, district, phone, website,
    opening_hours, serves_alcohol, amenities, source)
  VALUES (${[r.osm_id, r.name, r.name_ml, r.type, r.lat, r.lng, r.address, r.district, r.phone, r.website,
    r.opening_hours, r.serves_alcohol, r.amenities, r.source].map(sql).join(', ')})
  ON CONFLICT(osm_id) DO UPDATE SET name = excluded.name, name_ml = excluded.name_ml, type = excluded.type,
    lat = excluded.lat, lng = excluded.lng, address = excluded.address, district = excluded.district,
    phone = excluded.phone, website = excluded.website, opening_hours = excluded.opening_hours,
    serves_alcohol = excluded.serves_alcohol, amenities = excluded.amenities, updated_at = CURRENT_TIMESTAMP;`);

const n = execute(statements);
console.log(`Upserted ${n} venues, skipped ${skipped} (unclassified or unnamed).`);
