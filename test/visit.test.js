import test from 'node:test';
import assert from 'node:assert/strict';
import worker, { cleanRef } from '../src/worker.js';

test('cleanRef keeps short channel codes and rejects anything else', () => {
  assert.equal(cleanRef('WhatsApp'), 'whatsapp');
  assert.equal(cleanRef('page-kochi_food'), 'page-kochi_food');
  assert.equal(cleanRef(''), null);
  assert.equal(cleanRef('<script>'), null);
  assert.equal(cleanRef('a'.repeat(40)), null);
});

test('visit endpoint counts a valid ref per day', async () => {
  const calls = [];
  const DB = { prepare: (sql) => ({ bind: (...args) => ({ run: async () => calls.push([sql, args]) }), run: async () => calls.push([sql, []]) }) };
  const res = await worker.fetch(new Request('https://example.test/api/visit', { method: 'POST', body: JSON.stringify({ ref: 'Reddit' }) }), { DB });
  assert.equal(res.status, 200);
  const insert = calls.find(([sql]) => sql.startsWith('INSERT'));
  assert.equal(insert[1][1], 'reddit');
});

test('visit endpoint rejects a bad ref without touching the database', async () => {
  const DB = { prepare: () => { throw new Error('should not query'); } };
  const res = await worker.fetch(new Request('https://example.test/api/visit', { method: 'POST', body: '{"ref":"bad ref!"}' }), { DB });
  assert.equal(res.status, 400);
});
