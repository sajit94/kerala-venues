import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/worker.js';
import { makeToken } from '../src/auth.js';

const SECRET = 'session-test-secret';

test('session endpoint rejects a missing token', async () => {
  const response = await worker.fetch(new Request('https://example.test/api/session'), { SITE_SECRET: SECRET });

  assert.equal(response.status, 401);
  assert.deepEqual(await response.json(), { error: 'SIGN_IN' });
});

test('session endpoint returns the identity from a valid token', async () => {
  const token = await makeToken({ id: 12, name: 'Traveler_1234' }, SECRET);
  const response = await worker.fetch(new Request('https://example.test/api/session', {
    headers: { Authorization: `Bearer ${token}` },
  }), { SITE_SECRET: SECRET });

  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { id: 12, name: 'Traveler_1234' });
});
