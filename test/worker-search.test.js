import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/worker.js';

function makeEnv(rows) {
  const calls = [];
  return {
    calls,
    DB: {
      prepare(statement) {
        const call = { statement, args: [] };
        calls.push(call);
        return {
          bind(...args) {
            call.args = args;
            return this;
          },
          async all() {
            return { results: rows };
          },
        };
      },
    },
  };
}

test('venue search defaults missing coordinates to Kochi and applies SQL prefilters', async () => {
  const env = makeEnv([
    { id: 1, name: 'Harbor Bar', name_ml: null, type: 'BAR', lat: 9.95, lng: 76.2673, address: 'Kochi', g_rating: 4.5, g_count: 12, u_rating: 5, u_count: 1 },
    { id: 2, name: 'Distant Bar', name_ml: null, type: 'BAR', lat: 10.2, lng: 76.2673, address: 'Kochi', g_rating: null, g_count: null, u_rating: null, u_count: 0 },
    { id: 3, name: 'Harbor Cafe', name_ml: null, type: 'CAFE', lat: 9.95, lng: 76.2673, address: 'Kochi', g_rating: null, g_count: null, u_rating: null, u_count: 0 },
  ]);
  const response = await worker.fetch(new Request('https://example.test/api/venues?lat=nope&lng=76.2&radius=20&category=bars&q=Bar'), { DB: env.DB });
  const result = await response.json();

  assert.deepEqual(result.centre, { lat: 9.9312, lng: 76.2673, source: 'default' });
  assert.equal(result.radiusKm, 20);
  assert.equal(result.venues.length, 1);
  assert.equal(result.venues[0].id, 1);
  assert.equal(result.venues[0].u_rating, 5);
  assert.equal(result.venues[0].u_count, 1);
  assert.equal(typeof result.venues[0].distance_km, 'number');
  assert.match(env.calls[0].statement, /lat BETWEEN/);
  assert.match(env.calls[0].statement, /v\.type IN/);
  assert.match(env.calls[0].statement, /v\.name LIKE \? OR v\.name_ml LIKE \? OR v\.address LIKE \?/);
});

test('an unknown category returns an empty result without querying D1', async () => {
  const env = makeEnv([]);
  const response = await worker.fetch(new Request('https://example.test/api/venues?category=unknown'), { DB: env.DB });
  const result = await response.json();

  assert.equal(response.status, 200);
  assert.deepEqual(result.centre, { lat: 9.9312, lng: 76.2673, source: 'default' });
  assert.deepEqual(result.venues, []);
  assert.equal(env.calls.length, 0);
});
