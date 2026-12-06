import test from 'node:test';
import assert from 'node:assert/strict';
import { makeToken, readToken } from '../src/auth.js';

const SECRET = 'test-secret';

test('token round-trips for the right secret', async () => {
  const t = await makeToken({ id: 7, name: 'Traveler_1234' }, SECRET);
  const u = await readToken(t, SECRET);
  assert.equal(u.id, 7);
  assert.equal(u.name, 'Traveler_1234');
});

test('token fails for a different secret', async () => {
  const t = await makeToken({ id: 7, name: 'x' }, SECRET);
  assert.equal(await readToken(t, 'other'), null);
});

test('tampered payload is rejected', async () => {
  const t = await makeToken({ id: 7, name: 'x' }, SECRET);
  const s = t.split('.')[1];
  const forged = Buffer.from(JSON.stringify({ id: 1, name: 'admin', exp: Date.now() + 1e6 })).toString('base64url');
  assert.equal(await readToken(`${forged}.${s}`, SECRET), null);
});

test('missing secret fails closed', async () => {
  await assert.rejects(makeToken({ id: 1, name: 'x' }, ''));
  assert.equal(await readToken('a.b', ''), null);
});
