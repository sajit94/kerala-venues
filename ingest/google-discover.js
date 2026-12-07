// Discovers venues across Kerala with Google Places (New) Text Search and stores them in D1.
// Places already imported from OpenStreetMap at the same spot are skipped, so nothing is doubled.
// Needs GOOGLE_API_KEY (server-side key, Places API (New) only; keep it out of the browser).
// Usage: GOOGLE_API_KEY=... npm run ingest:google-discover -- [--max-requests 900] [--local]
// Billing: every request counts against a free monthly cap per SKU. Set a quota limit in
// Google Cloud so requests stop at the cap instead of being billed.
// Google terms: keep place_id long-term; refresh other fields within 30 days; show attribution;
// never store Google reviews or photos.
import { execute, query, sql } from './d1.js';

const KEY = process.env.GOOGLE_API_KEY;
if (!KEY) { console.error('Set GOOGLE_API_KEY first.'); process.exit(1); }
const ai = process.argv.indexOf('--max-requests');
const MAX_REQUESTS = ai > -1 ? Number(process.argv[ai + 1]) : 900; // under the 1,000 free calls per month for the Enterprise tier

// Kerala's 14 districts, with an approximate centre for each.
const DISTRICTS = [
  ['Thiruvananthapuram', 8.5241, 76.9366], ['Kollam', 8.8932, 76.6141], ['Pathanamthitta', 9.2648, 76.787],
  ['Alappuzha', 9.4981, 76.3388], ['Kottayam', 9.5916, 76.5222], ['Idukki', 9.8500, 76.9700],
  ['Ernakulam', 9.9816, 76.2999], ['Thrissur', 10.5276, 76.2144], ['Palakkad', 10.7867, 76.6548],
  ['Malappuram', 11.051, 76.0711], ['Kozhikode', 11.2588, 75.7804], ['Wayanad', 11.6854, 76.132],
  ['Kannur', 11.8745, 75.3704], ['Kasaragod', 12.4996, 74.9869],
];

// Each search term, and the venue type it stands for. BEVCO and toddy names are re-checked below.
const SEARCHES = [
  ['BEVCO liquor outlet', 'BEVCO'], ['Premium BEVCO outlet', 'PREMIUM_BEVCO'], ['beverages outlet Kerala State', 'BEVCO'],
  ['bar', 'BAR'], ['pub', 'PUB'], ['toddy shop', 'TODDY_SHOP'], ['kallu shaap', 'TODDY_SHOP'],
  ['wine shop', 'PRIVATE_SHOP'], ['beer shop', 'PRIVATE_SHOP'], ['restaurant serving liquor', 'RESTAURANT'], ['cafe', 'CAFE'],
];

const FIELDS = [
  'places.id', 'places.displayName', 'places.formattedAddress', 'places.location', 'places.businessStatus',
  'places.rating', 'places.userRatingCount', 'places.nationalPhoneNumber', 'places.websiteUri',
  'places.regularOpeningHours.weekdayDescriptions', 'nextPageToken',
].join(',');

const BEVCO = /bevco|beverages corporation|kerala state beverages|consumerfed/i;
const PREMIUM = /premium|elite/i;
const TODDY = /toddy|kallu|kalu|shaap/i;

function typeFor(name, hint) {
  if (BEVCO.test(name)) return PREMIUM.test(name) ? 'PREMIUM_BEVCO' : 'BEVCO';
  if (TODDY.test(name)) return 'TODDY_SHOP';
  return hint;
}

const serves = (type) => (['BEVCO', 'PREMIUM_BEVCO', 'PRIVATE_SHOP'].includes(type) ? 'TAKEAWAY'
  : type === 'CAFE' ? 'UNKNOWN' : 'YES');

const inKerala = (lat, lng) => lat >= 8.0 && lat <= 12.9 && lng >= 74.8 && lng <= 77.7;

function metres(aLat, aLng, bLat, bLng) {
  const R = 6371000, toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(bLat - aLat), dLng = toRad(bLng - aLng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(aLat)) * Math.cos(toRad(bLat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

const norm = (s) => (s || '').toLowerCase().replace(/[^a-z0-9]/g, '');

// Venues already in the database from OpenStreetMap and earlier runs.
const existing = query("SELECT name, lat, lng FROM venues").map((r) => ({ ...r, key: norm(r.name) }));
const isDuplicate = (name, lat, lng) => existing.some((e) =>
  metres(lat, lng, e.lat, e.lng) < 25 || (e.key === norm(name) && metres(lat, lng, e.lat, e.lng) < 120));

let requests = 0;
const found = new Map(); // place id -> row

async function searchPage(text, centre, pageToken) {
  const body = {
    textQuery: text, pageSize: 20, regionCode: 'IN', languageCode: 'en',
    locationBias: { circle: { center: { latitude: centre[0], longitude: centre[1] }, radius: 30000 } },
  };
  if (pageToken) body.pageToken = pageToken;
  requests++;
  const res = await fetch('https://places.googleapis.com/v1/places:searchText', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Goog-Api-Key': KEY, 'X-Goog-FieldMask': FIELDS },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`Google returned ${res.status}: ${(await res.text()).slice(0, 160)}`);
  return res.json();
}

outer:
for (const [district, dLat, dLng] of DISTRICTS) {
  for (const [term, hint] of SEARCHES) {
    let token = null;
    for (let page = 0; page < 3; page++) {
      if (requests >= MAX_REQUESTS) { console.warn(`Stopping at the request limit (${MAX_REQUESTS}).`); break outer; }
      let data;
      try {
        data = await searchPage(`${term} in ${district}, Kerala`, [dLat, dLng], token);
      } catch (e) {
        console.error(`${district} / ${term}: ${e.message}`);
        if (/ 429| 403/.test(e.message)) break outer; // quota or key problem: stop, don't keep calling
        break;
      }
      for (const p of data.places || []) {
        if (p.businessStatus && p.businessStatus !== 'OPERATIONAL') continue;
        const name = p.displayName?.text;
        const lat = p.location?.latitude, lng = p.location?.longitude;
        if (!name || typeof lat !== 'number' || !inKerala(lat, lng)) continue;
        const type = typeFor(name, hint);
        if (!found.has(p.id)) found.set(p.id, { ...p, name, lat, lng, type, district });
      }
      token = data.nextPageToken;
      if (!token) break;
      await new Promise((r) => setTimeout(r, 2000)); // Google asks for a short wait before a next page
    }
    await new Promise((r) => setTimeout(r, 150));
  }
}

const rows = [...found.values()].filter((p) => !isDuplicate(p.name, p.lat, p.lng));
const statements = rows.map((p) => `INSERT INTO venues (osm_id, name, type, lat, lng, address, district, phone, website,
    opening_hours, serves_alcohol, amenities, source, google_place_id, g_rating, g_count, g_hours, g_fetched_at)
  VALUES (${[`google:${p.id}`, p.name, p.type, p.lat, p.lng, p.formattedAddress ?? null, p.district,
    p.nationalPhoneNumber ?? null, p.websiteUri ?? null, null, serves(p.type), '[]', 'google', p.id,
    p.rating ?? null, p.userRatingCount ?? null,
    p.regularOpeningHours?.weekdayDescriptions ? JSON.stringify(p.regularOpeningHours.weekdayDescriptions) : null]
    .map(sql).join(', ')}, datetime('now'))
  ON CONFLICT(osm_id) DO UPDATE SET name = excluded.name, type = excluded.type, lat = excluded.lat, lng = excluded.lng,
    address = excluded.address, phone = excluded.phone, website = excluded.website, serves_alcohol = excluded.serves_alcohol,
    g_rating = excluded.g_rating, g_count = excluded.g_count, g_hours = excluded.g_hours,
    g_fetched_at = excluded.g_fetched_at, updated_at = CURRENT_TIMESTAMP;`);

console.log(`Requests used: ${requests}. Places found: ${found.size}. New after de-duplication: ${rows.length}.`);
if (statements.length) {
  const n = execute(statements);
  console.log(`Saved ${n} venues.`);
}
