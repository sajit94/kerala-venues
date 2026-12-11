// One Durable Object per venue = that venue's live chat room.
// Uses the WebSocket Hibernation API, so idle rooms cost nothing.
import { checkMessage, RateLimiter } from './moderation.js';

const json = (data) => new Response(JSON.stringify(data), { headers: { 'Content-Type': 'application/json' } });

export class ChatRoom {
  constructor(ctx, env) {
    this.ctx = ctx;
    this.env = env;
    this.limiter = new RateLimiter(5, 10_000); // per user, per room; resets if the room hibernates
    // Keep-alive: browsers send "ping" every 30 s so mobile networks and proxies don't drop idle sockets.
    // Answered by the runtime without waking the room, so it costs no Durable Object time.
    this.ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
  }

  async fetch(req) {
    const url = new URL(req.url);
    if (url.pathname === '/connect') return this.connect(req);
    if (url.pathname === '/presence') return json({ online: this.ctx.getWebSockets().length });
    if (url.pathname === '/removed' && req.method === 'POST') {
      const { id } = await req.json();
      this.broadcast({ t: 'removed', id });
      return json({ ok: true });
    }
    return new Response('Not found', { status: 404 });
  }

  connect(req) {
    const pair = new WebSocketPair();
    const client = pair[0];
    const server = pair[1];
    // Identity and venue come from the Worker (after token check), never from the browser.
    server.serializeAttachment({
      id: Number(req.headers.get('X-User-Id')),
      name: req.headers.get('X-User-Name'),
      venueId: Number(req.headers.get('X-Venue-Id')),
    });
    this.ctx.acceptWebSocket(server);
    this.presence(server.deserializeAttachment().venueId);
    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws, raw) {
    const u = ws.deserializeAttachment();
    if (!u) return;
    const reply = (o) => ws.send(JSON.stringify(o));

    let m;
    try { m = JSON.parse(raw); } catch { return; }
    if (m.t !== 'msg') return;

    const row = await this.env.DB.prepare('SELECT muted_until FROM users WHERE id = ?').bind(u.id).first();
    if (row && row.muted_until > Date.now()) return reply({ t: 'error', code: 'MUTED' });
    if (!this.limiter.allow(u.id)) return reply({ t: 'error', code: 'RATE_LIMIT' });

    const body = String(m.body || '').trim();
    const check = checkMessage(body);
    if (!check.ok) return reply({ t: 'error', code: check.code });

    const ts = Date.now();
    const res = await this.env.DB
      .prepare('INSERT INTO messages (venue_id, user_id, body, ts) VALUES (?, ?, ?, ?)')
      .bind(u.venueId, u.id, body, ts).run();
    const visited = !!(await this.env.DB
      .prepare('SELECT 1 FROM check_ins WHERE user_id = ? AND venue_id = ? LIMIT 1')
      .bind(u.id, u.venueId).first());

    this.broadcast({ t: 'msg', id: res.meta.last_row_id, name: u.name, visited, body, ts });
  }

  webSocketClose(ws) {
    const u = ws.deserializeAttachment();
    this.presence(u?.venueId, ws);
  }

  webSocketError(ws) {
    const u = ws.deserializeAttachment();
    this.presence(u?.venueId, ws);
  }

  send(ws, o) {
    try { ws.send(JSON.stringify(o)); } catch { /* socket already gone */ }
  }

  broadcast(o, except) {
    for (const ws of this.ctx.getWebSockets()) if (ws !== except) this.send(ws, o);
  }

  presence(venueId, leaving) {
    const online = this.ctx.getWebSockets().filter((s) => s !== leaving).length;
    this.broadcast({ t: 'presence', venueId, online }, leaving);
  }
}
