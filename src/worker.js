// Kerala Venues API on Cloudflare Workers. Static pages are served from public/ by the assets binding.
import { makeToken, readToken } from './auth.js';
import { verifyCheckIn } from './geofence.js';
import { checkMessage, AUTO_MUTE_REPORTS, AUTO_MUTE_MS } from './moderation.js';

export { ChatRoom } from './chat-room.js';

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
  });
const fail = (code, status) => json({ error: code }, status);

const RATING_SQL = `(SELECT ROUND(AVG(stars), 1) FROM reviews r WHERE r.venue_id = v.id) AS u_rating,
                    (SELECT COUNT(*) FROM reviews r WHERE r.venue_id = v.id) AS u_count`;

const roomFor = (env, venueId) => env.CHAT.get(env.CHAT.idFromName(String(venueId)));

async function presenceOf(env, venueId) {
  try {
    const r = await roomFor(env, venueId).fetch('https://room/presence');
    return (await r.json()).online;
  } catch {
    return 0;
  }
}

async function currentUser(request, env) {
  const h = request.headers.get('Authorization') || '';
  return readToken(h.replace(/^Bearer /, ''), env.SITE_SECRET);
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
    return json({ ok: true, venues: r.c });
  }
  if (a === 'config' && m === 'GET') return json({ mapsKey: env.GOOGLE_MAPS_BROWSER_KEY || null });
  if (a === 'ws' && m === 'GET') return connectChat(request, env, url);

  if (a === 'venues' && !b && m === 'GET') return listVenues(env, url);
  if (a === 'venues' && b && !c && m === 'GET') return getVenue(env, b);
  if (a === 'venues' && c === 'reviews' && m === 'GET') return listReviews(env, b);
  if (a === 'venues' && c === 'reviews' && m === 'POST') return postReview(request, env, b);
  if (a === 'venues' && c === 'check-in' && m === 'POST') return checkIn(request, env, b);
  if (a === 'venues' && c === 'messages' && m === 'GET') return listMessages(env, b);
  if (a === 'guest' && m === 'POST') return createGuest(request, env);
  if (a === 'messages' && c === 'report' && m === 'POST') return reportMessage(request, env, b);

  return fail('NOT_FOUND', 404);
}

async function listVenues(env, url) {
  const where = [];
  const args = [];
  const bbox = url.searchParams.get('bbox');
  const type = url.searchParams.get('type');
  const q = url.searchParams.get('q');
  const limit = Math.min(Number(url.searchParams.get('limit')) || 1500, 3000);

  if (bbox) {
    const [w, s, e, n] = bbox.split(',').map(Number);
    if ([w, s, e, n].every(Number.isFinite)) {
      where.push('lat BETWEEN ? AND ? AND lng BETWEEN ? AND ?');
      args.push(s, n, w, e);
    }
  }
  if (type) {
    const ts = type.split(',').filter((t) => /^[A-Z_]+$/.test(t));
    if (ts.length) {
      where.push(`type IN (${ts.map(() => '?').join(',')})`);
      args.push(...ts);
    }
  }
  if (q) {
    const like = `%${q.slice(0, 60)}%`;
    where.push('(name LIKE ? OR address LIKE ? OR name_ml LIKE ?)');
    args.push(like, like, like);
  }

  const sql = `SELECT v.id, v.name, v.name_ml, v.type, v.lat, v.lng, v.address, v.serves_alcohol,
                      v.g_rating, v.g_count, ${RATING_SQL}
               FROM venues v ${where.length ? 'WHERE ' + where.join(' AND ') : ''} LIMIT ${limit}`;
  const { results } = await env.DB.prepare(sql).bind(...args).all();
  return json({ venues: results });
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
  for (let i = 0; i < 5; i++) {
    const n = 1000 + (crypto.getRandomValues(new Uint32Array(1))[0] % 9000);
    const name = `Traveler_${n}`;
    try {
      const r = await env.DB.prepare('INSERT INTO users (name) VALUES (?)').bind(name).run();
      const user = { id: r.meta.last_row_id, name };
      return json({ token: await makeToken(user, env.SITE_SECRET), name });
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
  const u = await readToken(url.searchParams.get('token'), env.SITE_SECRET);
  if (!u) return fail('SIGN_IN', 401);
  const venueId = Number(url.searchParams.get('venue'));
  if (!Number.isInteger(venueId) || venueId <= 0) return fail('BAD_VENUE', 400);
  const exists = await env.DB.prepare('SELECT 1 FROM venues WHERE id = ?').bind(venueId).first();
  if (!exists) return fail('NOT_FOUND', 404);

  const headers = new Headers(request.headers);
  headers.set('X-User-Id', String(u.id));
  headers.set('X-User-Name', u.name);
  headers.set('X-Venue-Id', String(venueId));
  return roomFor(env, venueId).fetch(new Request('https://room/connect', { headers }));
}
