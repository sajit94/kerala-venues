// Enriches venues with Google Places (New) rating, rating count, opening hours and place_id.
// Needs GOOGLE_API_KEY (server-side key, Places API (New) only; keep it out of the browser).
// Usage: GOOGLE_API_KEY=... npm run ingest:google -- --limit 200 [--local]
// Google terms: keep place_id long-term; refresh other fields within 30 days; show attribution;
// never store Google reviews or photos.
import { execute, query, sql } from './d1.js';

const KEY = process.env.GOOGLE_API_KEY;
if (!KEY) { console.error('Set GOOGLE_API_KEY first.'); process.exit(1); }
const li = process.argv.indexOf('--limit');
const LIMIT = li > -1 ? Number(process.argv[li + 1]) : 200;

const todo = query(`SELECT id, name, lat, lng FROM venues
  WHERE google_place_id IS NULL OR g_fetched_at < datetime('now', '-25 days')
  ORDER BY (google_place_id IS NULL) DESC LIMIT ${LIMIT}`);

const statements = [];
let stop = false;
for (const v of todo) {
  if (stop) break;
  const res = await fetch('https://places.googleapis.com/v1/places:searchText', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Goog-Api-Key': KEY,
      'X-Goog-FieldMask': 'places.id,places.rating,places.userRatingCount,places.regularOpeningHours.weekdayDescriptions',
    },
    body: JSON.stringify({
      textQuery: v.name, maxResultCount: 1,
      locationBias: { circle: { center: { latitude: v.lat, longitude: v.lng }, radius: 150 } },
    }),
  });
  if (!res.ok) {
    console.error(v.id, res.status, (await res.text()).slice(0, 120));
    if (res.status === 429 || res.status === 403) stop = true;
    continue;
  }
  const p = (await res.json()).places?.[0];
  if (p) {
    statements.push(`UPDATE venues SET google_place_id = ${sql(p.id)}, g_rating = ${sql(p.rating ?? null)},
      g_count = ${sql(p.userRatingCount ?? null)}, g_hours = ${sql(JSON.stringify(p.regularOpeningHours?.weekdayDescriptions ?? null))},
      g_fetched_at = datetime('now') WHERE id = ${sql(v.id)};`);
  }
  await new Promise((r) => setTimeout(r, 120));
}

const n = execute(statements);
console.log(`Enriched ${n} of ${todo.length}.`);
