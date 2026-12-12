import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/worker.js';
import { makeToken } from '../src/auth.js';

const SECRET = 'chat-test-secret';

test('config hands the browser the Ola Maps key, or null when it is not set', async () => {
  const withKey = await worker.fetch(new Request('https://example.test/api/config'), { OLA_MAPS_KEY: 'k123' });
  assert.deepEqual(await withKey.json(), { olaKey: 'k123' });
  const without = await worker.fetch(new Request('https://example.test/api/config'), {});
  assert.deepEqual(await without.json(), { olaKey: null });
});

test('the common chat connects to room 0 without a venue lookup', async () => {
  const token = await makeToken({ id: 7, name: 'Traveler_7777' }, SECRET);
  let roomName = null, dbUsed = false;
  const env = {
    SITE_SECRET: SECRET,
    DB: { prepare() { dbUsed = true; throw new Error('no venue lookup expected'); } },
    CHAT: {
      idFromName: (n) => { roomName = n; return n; },
      get: () => ({ fetch: async (req) => new Response(req.headers.get('X-Venue-Id')) }),
    },
  };
  const res = await worker.fetch(new Request(`https://example.test/api/ws?room=lounge&token=${encodeURIComponent(token)}`, {
    headers: { Upgrade: 'websocket' },
  }), env);
  assert.equal(await res.text(), '0');
  assert.equal(roomName, '0');
  assert.equal(dbUsed, false);
});

test('a venue chat still rejects venue 0 when asked for by venue id', async () => {
  const token = await makeToken({ id: 7, name: 'Traveler_7777' }, SECRET);
  const res = await worker.fetch(new Request(`https://example.test/api/ws?venue=0&token=${encodeURIComponent(token)}`, {
    headers: { Upgrade: 'websocket' },
  }), { SITE_SECRET: SECRET });
  assert.equal(res.status, 400);
});

test('a map place with a bad id or outside Kerala is refused', async () => {
  const post = (body) => worker.fetch(new Request('https://example.test/api/venues/from-map', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  }), {});
  assert.equal((await post({ placeId: 'x', name: 'Bar', type: 'BAR', lat: 9.9, lng: 76.2 })).status, 400);
  assert.equal((await post({ placeId: 'ola_123', name: 'Bar', type: 'BAR', lat: 19.0, lng: 72.8 })).status, 400);
  assert.equal((await post({ placeId: 'ola_123', name: 'Bar', type: 'NOPE', lat: 9.9, lng: 76.2 })).status, 400);
});
