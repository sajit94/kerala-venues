import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/worker.js';
import { makeToken } from '../src/auth.js';

function env(fixVotes) {
  const runs = [];
  return {
    runs, SITE_SECRET: 's',
    DB: { prepare(sql) { const st = { sql, args: [] }; return {
      bind(...a) { st.args = a; return this; },
      async first() { if (/FROM category_reports/.test(sql)) return fixVotes ? { suggested: 'kallu', c: fixVotes } : null; if (/SELECT name/.test(sql)) return { name: 'Kallu Shap' }; return { id: 7 }; },
      async run() { runs.push(st); return {}; },
    }; } },
  };
}
const req = async (body, token) => new Request('https://x.test/api/venues/7/category-report', { method: 'POST', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) });

test('category report needs sign-in and a real category', async () => {
  assert.equal((await worker.fetch(await req({ suggested: 'kallu' }), env(0))).status, 401);
  const t = await makeToken({ id: 1, name: 'T' }, 's');
  assert.equal((await worker.fetch(await req({ suggested: 'favorites' }, t), env(0))).status, 400);
});

test('one report is saved; three matching reports correct the venue type', async () => {
  const t = await makeToken({ id: 1, name: 'T' }, 's');
  const e1 = env(1);
  const r1 = await worker.fetch(await req({ suggested: 'kallu' }, t), e1);
  assert.equal(r1.status, 201);
  assert.equal((await r1.json()).corrected, null);
  assert.ok(!e1.runs.some((r) => /UPDATE venues/.test(r.sql)));
  const e3 = env(3);
  const r3 = await worker.fetch(await req({ suggested: 'kallu' }, t), e3);
  assert.equal((await r3.json()).corrected, 'kallu');
  assert.deepEqual(e3.runs.find((r) => /UPDATE venues/.test(r.sql)).args, ['TODDY_SHOP', 7]);
});
