// Venues (India-wide) API on Cloudflare Workers. Static pages are served from public/ by the assets binding.
import { makeToken, readToken } from './auth.js';
import { verifyCheckIn } from './geofence.js';
import { checkMessage, AUTO_MUTE_REPORTS, AUTO_MUTE_MS } from './moderation.js';
import { bboxFor, CATEGORY_GROUPS, filterAndSort } from './search.js';
import { olaPlaces } from './places.js';

export { ChatRoom } from './chat-room.js';

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
  });
const fail = (code, status) => json({ error: code }, status);

const RATING_SQL = `(SELECT ROUND(AVG(stars), 1) FROM reviews r WHERE r.venue_id = v.id) AS u_rating,
                    (SELECT COUNT(*) FROM reviews r WHERE r.venue_id = v.id) AS u_count`;

// Room 0 is the common chat ("the lounge") that everyone shares. Venue rooms use the venue id.
const LOUNGE_ID = 0;
const roomFor = (env, venueId) => env.CHAT.get(env.CHAT.idFromName(String(venueId)));

async function presenceOf(env, venueId) {
  try {
    const r = await roomFor(env, venueId).fetch('https://room/presence');
    return (await r.json()).online;
  } catch {
    return 0;
  }
}

// Signing secret for guest sessions. Uses the SITE_SECRET secret when it is set; otherwise the Worker makes a
// random one once and keeps it in D1, so sign-in, chat and "Add a place" work without any manual setup.
let cachedSecret = null;
async function siteSecret(env) {
  if (env.SITE_SECRET) return env.SITE_SECRET;
  if (cachedSecret) return cachedSecret;
  await env.DB.prepare('CREATE TABLE IF NOT EXISTS app_secrets (name TEXT PRIMARY KEY, value TEXT NOT NULL)').run();
  const fresh = Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) => b.toString(16).padStart(2, '0')).join('');
  await env.DB.prepare("INSERT OR IGNORE INTO app_secrets (name, value) VALUES ('session', ?)").bind(fresh).run();
  const row = await env.DB.prepare("SELECT value FROM app_secrets WHERE name = 'session'").first();
  cachedSecret = row.value;
  return cachedSecret;
}

async function currentUser(request, env) {
  const h = request.headers.get('Authorization') || '';
  return readToken(h.replace(/^Bearer /, ''), await siteSecret(env));
}

export default {
  async fetch(request, env) {
    try {
      return await route(request, env);
    } catch (e) {
      console.error(e);
      return fail('SERVER_ERROR', 500);
    }
  },
};

async function route(request, env) {
  const url = new URL(request.url);
  const [api, a, b, c] = url.pathname.split('/').filter(Boolean);
  const m = request.method;
  if (api !== 'api') return fail('NOT_FOUND', 404);

  if (a === 'health' && m === 'GET') {
    const r = await env.DB.prepare('SELECT COUNT(*) AS c FROM venues').first();
    return json({ ok: true, venues: r.c, sessions: Boolean(await siteSecret(env)), map: Boolean(env.OLA_MAPS_KEY) });
  }
  if (a === 'session' && m === 'GET') {
    const u = await currentUser(request, env);
    return u ? json({ id: u.id, name: u.name }) : fail('SIGN_IN', 401);
  }
  if (a === 'ws' && m === 'GET') return connectChat(request, env, url);
  // Browser map settings. The Ola Maps key is a browser key by design; restrict it to this site's domain in Krutrim Cloud.
  if (a === 'config' && m === 'GET') return json({ olaKey: env.OLA_MAPS_KEY || null });
  if (a === 'lounge' && !b && m === 'GET') return json({ online: await presenceOf(env, LOUNGE_ID) });
  if (a === 'lounge' && b === 'messages' && m === 'GET') return listMessages(env, String(LOUNGE_ID));

  if (a === 'places' && m === 'GET') return listPlaces(request, env, url);
  if (a === 'venues' && !b && m === 'GET') return listVenues(env, url);
  if (a === 'venues' && !b && m === 'POST') return suggestVenue(request, env);
  if (a === 'venues' && b === 'from-map' && m === 'POST') return saveMapPlace(request, env);
  if (a === 'venues' && b && !c && m === 'GET') return getVenue(env, b);
  if (a === 'venues' && c === 'reviews' && m === 'GET') return listReviews(env, b);
  if (a === 'venues' && c === 'reviews' && m === 'POST') return postReview(request, env, b);
  if (a === 'venues' && c === 'check-in' && m === 'POST') return checkIn(request, env, b);
  if (a === 'venues' && c === 'messages' && m === 'GET') return listMessages(env, b);
  if (a === 'guest' && m === 'POST') return createGuest(request, env);
  if (a === 'messages' && c === 'report' && m === 'POST') return reportMessage(request, env, b);

  return fail('NOT_FOUND', 404);
}

// The venue list: places from Ola Maps, plus places travellers added themselves ("Add a place").
// Ola places that someone has opened before are matched to their saved row so chat and ratings carry over.
async function listPlaces(request, env, url) {
  const requestedLat = parseCoordinate(url.searchParams.get('lat'), -90, 90);
  const requestedLng = parseCoordinate(url.searchParams.get('lng'), -180, 180);
  const useDefault = requestedLat === null || requestedLng === null;
  const lat = useDefault ? 9.9312 : requestedLat;
  const lng = useDefault ? 76.2673 : requestedLng;
  const radius = Number(url.searchParams.get('radius'));
  const radiusKm = [5, 10, 15, 20, 400].includes(radius) ? Math.min(radius, 50) : 15;
  const category = (url.searchParams.get('category') || 'all').trim().toLowerCase();
  const q = (url.searchParams.get('q') || '').slice(0, 60).trim();
  const centre = { lat, lng, source: useDefault ? 'default' : 'user' };

  // Cache each search for 10 minutes (rounded to ~1 km) to stay well inside Ola's free allowance.
  const cacheKey = new Request(`https://cache.local/places?${new URLSearchParams({
    lat: lat.toFixed(2), lng: lng.toFixed(2), r: String(radiusKm), c: category, q: q.toLowerCase(),
  })}`);
  const cache = typeof caches !== 'undefined' ? caches.default : null;
  let found = null;
  const hit = cache && await cache.match(cacheKey);
  if (hit) found = await hit.json();
  else {
    found = await olaPlaces({ env, origin: url.origin, lat, lng, radiusKm, category, q });
    if (found.error) return json({ error: found.error, olaStatus: found.olaStatus ?? null, detail: found.detail ?? null, centre, radiusKm, venues: [] }, found.status);
    if (cache) await cache.put(cacheKey, new Response(JSON.stringify(found), { headers: { 'Cache-Control': 'max-age=600' } }));
  }

  const places = found.places;
  const saved = new Map();
  if (places.length) {
    const keys = places.map((p) => `ola:${p.placeId}`);
    const { results } = await env.DB.prepare(`SELECT v.id, v.osm_id, ${RATING_SQL} FROM venues v WHERE v.osm_id IN (${keys.map(() => '?').join(',')})`)
      .bind(...keys).all();
    for (const r of results) saved.set(r.osm_id, r);
  }
  const venues = places.map((p) => {
    const row = saved.get(`ola:${p.placeId}`);
    return { ...p, id: row ? row.id : `ola:${p.placeId}`, source: 'ola', amenities: [], u_rating: row?.u_rating ?? null, u_count: row?.u_count ?? 0 };
  });

  // Places travellers added with "Add a place".
  const types = CATEGORY_GROUPS[category] || CATEGORY_GROUPS.all;
  const b = bboxFor(lat, lng, radiusKm);
  const { results: added } = await env.DB.prepare(`SELECT v.id, v.name, v.type, v.lat, v.lng, v.address, v.source, v.verified, ${RATING_SQL}
      FROM venues v WHERE v.source = 'user' AND v.lat BETWEEN ? AND ? AND v.lng BETWEEN ? AND ?
      AND v.type IN (${types.map(() => '?').join(',')})`).bind(b.minLat, b.maxLat, b.minLng, b.maxLng, ...types).all();
  const userPlaces = filterAndSort(added, { lat, lng, radiusKm, types, q }).map((v) => ({ ...v, amenities: [] }));

  const all = [...venues, ...userPlaces].sort((x, y) => (x.distance_km ?? 1e9) - (y.distance_km ?? 1e9));
  return json({ centre, radiusKm, venues: all, from: 'ola' });
}

async function listVenues(env, url) {
  const requestedLat = parseCoordinate(url.searchParams.get('lat'), -90, 90);
  const requestedLng = parseCoordinate(url.searchParams.get('lng'), -180, 180);
  const useDefaultCentre = requestedLat === null || requestedLng === null;
  const lat = useDefaultCentre ? 9.9312 : requestedLat;
  const lng = useDefaultCentre ? 76.2673 : requestedLng;
  const radius = Number(url.searchParams.get('radius'));
  const radiusKm = [5, 10, 15, 20, 400].includes(radius) ? radius : 15;
  const category = (url.searchParams.get('category') || 'all').trim().toLowerCase();
  const types = CATEGORY_GROUPS[category];
  const q = (url.searchParams.get('q') || '').slice(0, 60).trim();
  const centre = { lat, lng, source: useDefaultCentre ? 'default' : 'user' };

  if (!types) return json({ centre, radiusKm, venues: [] });

  const bounds = bboxFor(lat, lng, radiusKm);
  const where = [
    '((v.lat BETWEEN ? AND ? AND v.lng BETWEEN ? AND ?) OR v.lat IS NULL OR v.lng IS NULL)',
    `v.type IN (${types.map(() => '?').join(',')})`,
  ];
  const args = [bounds.minLat, bounds.maxLat, bounds.minLng, bounds.maxLng, ...types];
  if (q) {
    where.push('(v.name LIKE ? OR v.name_ml LIKE ? OR v.address LIKE ?)');
    const like = `%${q}%`;
    args.push(like, like, like);
  }

  const sql = `SELECT v.id, v.name, v.name_ml, v.type, v.lat, v.lng, v.address, v.district, v.phone, v.website,
                      v.opening_hours, v.g_hours, v.google_place_id, v.serves_alcohol, v.amenities,
                      v.g_rating, v.g_count, v.source, v.verified, ${RATING_SQL}
               FROM venues v WHERE ${where.join(' AND ')}`;
  const { results } = await env.DB.prepare(sql).bind(...args).all();
  const venues = filterAndSort(results, { lat, lng, radiusKm, types, q }).map(withParsedFields);
  return json({ centre, radiusKm, venues });
}

const VENUE_TYPES = ['BAR', 'PUB', 'TODDY_SHOP', 'BEVCO', 'PREMIUM_BEVCO', 'PRIVATE_SHOP', 'RESTAURANT', 'CAFE'];
const SUGGESTIONS_PER_DAY = 5;

// A signed-in person adds a place they know. It is saved as unverified until someone checks it.
async function suggestVenue(request, env) {
  const u = await currentUser(request, env);
  if (!u) return fail('SIGN_IN', 401);
  const body = await request.json().catch(() => ({}));
  const name = String(body.name || '').trim();
  const type = String(body.type || '');
  const address = String(body.address || '').trim().slice(0, 160) || null;
  const lat = parseCoordinate(String(body.lat ?? ''), 6.5, 35.7);
  const lng = parseCoordinate(String(body.lng ?? ''), 68.0, 97.5);
  if (name.length < 2 || name.length > 80) return fail('BAD_NAME', 400);
  if (!VENUE_TYPES.includes(type)) return fail('BAD_TYPE', 400);
  if (lat === null || lng === null) return fail('OUTSIDE_KERALA', 400);
  const check = checkMessage(`${name} ${address || ''}`);
  if (!check.ok) return fail(check.code, 400);
  const recent = await env.DB.prepare(`SELECT COUNT(*) AS c FROM venues
      WHERE submitted_by = ? AND created_at >= datetime('now', '-1 day')`).bind(u.id).first();
  if (recent.c >= SUGGESTIONS_PER_DAY) return fail('TOO_MANY', 429);
  const dupe = await env.DB.prepare(`SELECT id FROM venues
      WHERE lower(name) = lower(?) AND ABS(lat - ?) < 0.0003 AND ABS(lng - ?) < 0.0003 LIMIT 1`).bind(name, lat, lng).first();
  if (dupe) return fail('DUPLICATE', 409);
  const serves = ['BEVCO', 'PREMIUM_BEVCO', 'PRIVATE_SHOP'].includes(type) ? 'TAKEAWAY' : type === 'CAFE' ? 'UNKNOWN' : 'YES';
  const row = await env.DB.prepare(`INSERT INTO venues (osm_id, name, type, lat, lng, address, serves_alcohol, amenities, source, verified, submitted_by, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, '[]', 'user', 0, ?, datetime('now')) RETURNING id`)
    .bind(`user:${crypto.randomUUID()}`, name, type, lat, lng, address, serves, u.id).first();
  return json({ ok: true, id: row.id }, 201);
}

// A place found on Ola Maps (not yet in our list) is saved the first time someone opens it, so it gets its own
// page, chat and reviews. Same place = same Ola place id, so it is only ever saved once.
async function saveMapPlace(request, env) {
  const body = await request.json().catch(() => ({}));
  const placeId = String(body.placeId || '').trim();
  const name = String(body.name || '').trim();
  const type = String(body.type || '');
  const address = String(body.address || '').trim().slice(0, 200) || null;
  const lat = parseCoordinate(String(body.lat ?? ''), 6.5, 35.7);
  const lng = parseCoordinate(String(body.lng ?? ''), 68.0, 97.5);
  if (!/^[\w:.-]{3,120}$/.test(placeId)) return fail('BAD_PLACE', 400);
  if (name.length < 2 || name.length > 100) return fail('BAD_NAME', 400);
  if (!VENUE_TYPES.includes(type)) return fail('BAD_TYPE', 400);
  if (lat === null || lng === null) return fail('OUTSIDE_KERALA', 400);
  const key = `ola:${placeId}`;
  const existing = await env.DB.prepare('SELECT id FROM venues WHERE osm_id = ?').bind(key).first();
  if (existing) return json({ id: existing.id });
  const serves = ['BEVCO', 'PREMIUM_BEVCO', 'PRIVATE_SHOP'].includes(type) ? 'TAKEAWAY' : type === 'CAFE' ? 'UNKNOWN' : 'YES';
  const row = await env.DB.prepare(`INSERT INTO venues (osm_id, name, type, lat, lng, address, serves_alcohol, amenities, source, verified, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, '[]', 'ola', 0, datetime('now'))
      ON CONFLICT(osm_id) DO UPDATE SET name = excluded.name RETURNING id`)
    .bind(key, name, type, lat, lng, address, serves).first();
  return json({ id: row.id }, 201);
}

// Turn the JSON text columns into arrays, and never send broken JSON to the browser.
function withParsedFields(venue) {
  return {
    ...venue,
    amenities: parseJsonArray(venue.amenities),
    g_hours: parseJsonArray(venue.g_hours),
  };
}

function parseJsonArray(value) {
  if (!value) return [];
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function parseCoordinate(value, min, max) {
  if (value === null || value.trim() === '') return null;
  const coordinate = Number(value);
  return Number.isFinite(coordinate) && coordinate >= min && coordinate <= max ? coordinate : null;
}

async function getVenue(env, idStr) {
  const id = Number(idStr);
  if (!Number.isInteger(id)) return fail('NOT_FOUND', 404);
  const v = await env.DB.prepare(`SELECT v.*, ${RATING_SQL} FROM venues v WHERE v.id = ?`).bind(id).first();
  if (!v) return fail('NOT_FOUND', 404);
  v.amenities = JSON.parse(v.amenities || '[]');
  v.g_hours = v.g_hours ? JSON.parse(v.g_hours) : null;
  const visited = await env.DB.prepare('SELECT COUNT(DISTINCT user_id) AS c FROM check_ins WHERE venue_id = ?').bind(id).first();
  v.visited = visited.c;
  v.online = await presenceOf(env, id);
  return json(v);
}

async function listReviews(env, idStr) {
  const { results } = await env.DB.prepare(`SELECT r.stars, r.body, r.created_at, u.name
      FROM reviews r JOIN users u ON u.id = r.user_id
      WHERE r.venue_id = ? ORDER BY r.id DESC LIMIT 50`).bind(Number(idStr)).all();
  return json({ reviews: results });
}

async function postReview(request, env, idStr) {
  const u = await currentUser(request, env);
  if (!u) return fail('SIGN_IN', 401);
  const { stars, body } = await request.json().catch(() => ({}));
  const st = Number(stars);
  if (!(st >= 1 && st <= 5)) return fail('BAD_STARS', 400);
  const text = String(body || '').slice(0, 800);
  const check = text ? checkMessage(text) : { ok: true };
  if (!check.ok) return fail(check.code, 400);
  await env.DB.prepare(`INSERT INTO reviews (venue_id, user_id, stars, body) VALUES (?, ?, ?, ?)
      ON CONFLICT(venue_id, user_id) DO UPDATE SET stars = excluded.stars, body = excluded.body`)
    .bind(Number(idStr), u.id, st, text).run();
  return json({ ok: true }, 201);
}

async function checkIn(request, env, idStr) {
  const u = await currentUser(request, env);
  if (!u) return fail('SIGN_IN', 401);
  const venueId = Number(idStr);
  const venue = await env.DB.prepare('SELECT id, lat, lng FROM venues WHERE id = ?').bind(venueId).first();
  if (!venue) return fail('NOT_FOUND', 404);
  const { lat, lng, accuracy } = await request.json().catch(() => ({}));
  const last = await env.DB.prepare('SELECT MAX(ts) AS t FROM check_ins WHERE user_id = ? AND venue_id = ?')
    .bind(u.id, venueId).first();
  const r = verifyCheckIn({ venue, lat: Number(lat), lng: Number(lng), accuracy: Number(accuracy), lastCheckInAt: last?.t });
  if (!r.ok) return fail(r.code, r.code === 'COOLDOWN' ? 429 : 403);
  // Time only, never coordinates.
  await env.DB.prepare('INSERT INTO check_ins (venue_id, user_id, ts) VALUES (?, ?, ?)').bind(venueId, u.id, Date.now()).run();
  return json({ visited: true });
}

async function listMessages(env, idStr) {
  const vid = Number(idStr);
  const { results } = await env.DB.prepare(`SELECT m.id, m.body, m.ts, u.name,
      EXISTS (SELECT 1 FROM check_ins c WHERE c.user_id = m.user_id AND c.venue_id = m.venue_id) AS visited
    FROM messages m JOIN users u ON u.id = m.user_id
    WHERE m.venue_id = ? AND m.hidden = 0 ORDER BY m.id DESC LIMIT 60`).bind(vid).all();
  return json({
    messages: results.reverse().map((m) => ({ id: m.id, body: m.body, ts: m.ts, name: m.name, visited: !!m.visited })),
  });
}

async function createGuest(request, env) {
  const { ageConfirmed, consent } = await request.json().catch(() => ({}));
  if (!ageConfirmed || !consent) return fail('AGE_OR_CONSENT_REQUIRED', 400);
  const secret = await siteSecret(env);
  for (let i = 0; i < 5; i++) {
    const n = 1000 + (crypto.getRandomValues(new Uint32Array(1))[0] % 9000);
    const name = `Traveler_${n}`;
    try {
      const r = await env.DB.prepare('INSERT INTO users (name) VALUES (?)').bind(name).run();
      const user = { id: r.meta.last_row_id, name };
      return json({ token: await makeToken(user, secret), name });
    } catch {
      /* name collision, try another */
    }
  }
  return fail('TRY_AGAIN', 500);
}

async function reportMessage(request, env, idStr) {
  const u = await currentUser(request, env);
  if (!u) return fail('SIGN_IN', 401);
  const mid = Number(idStr);
  const msg = await env.DB.prepare('SELECT id, user_id, venue_id FROM messages WHERE id = ?').bind(mid).first();
  if (!msg) return fail('NOT_FOUND', 404);
  await env.DB.prepare('INSERT OR IGNORE INTO reports (message_id, reporter_id, ts) VALUES (?, ?, ?)')
    .bind(mid, u.id, Date.now()).run();
  const n = await env.DB.prepare('SELECT COUNT(*) AS c FROM reports WHERE message_id = ?').bind(mid).first();
  if (n.c >= AUTO_MUTE_REPORTS) {
    await env.DB.batch([
      env.DB.prepare('UPDATE messages SET hidden = 1 WHERE id = ?').bind(mid),
      env.DB.prepare('UPDATE users SET muted_until = ? WHERE id = ?').bind(Date.now() + AUTO_MUTE_MS, msg.user_id),
    ]);
    await roomFor(env, msg.venue_id).fetch('https://room/removed', {
      method: 'POST',
      body: JSON.stringify({ id: mid }),
      headers: { 'Content-Type': 'application/json' },
    });
  }
  return json({ ok: true });
}

async function connectChat(request, env, url) {
  if (request.headers.get('Upgrade') !== 'websocket') return fail('UPGRADE_REQUIRED', 426);
  const u = await readToken(url.searchParams.get('token'), await siteSecret(env));
  if (!u) return fail('SIGN_IN', 401);
  const lounge = url.searchParams.get('room') === 'lounge';
  const venueId = lounge ? LOUNGE_ID : Number(url.searchParams.get('venue'));
  if (!lounge) {
    if (!Number.isInteger(venueId) || venueId <= 0) return fail('BAD_VENUE', 400);
    const exists = await env.DB.prepare('SELECT 1 FROM venues WHERE id = ?').bind(venueId).first();
    if (!exists) return fail('NOT_FOUND', 404);
  }

  const headers = new Headers(request.headers);
  headers.set('X-User-Id', String(u.id));
  headers.set('X-User-Name', u.name);
  headers.set('X-Venue-Id', String(venueId));
  return roomFor(env, venueId).fetch(new Request('https://room/connect', { headers }));
}
