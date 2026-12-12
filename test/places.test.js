import test from 'node:test';
import assert from 'node:assert/strict';
import { olaPlaces, parseOla } from '../src/places.js';

const ola = (list) => ({ ok: true, status: 200, json: async () => ({ predictions: list }), text: async () => '' });

test('parseOla keeps India places with coordinates and drops the rest', () => {
  const out = parseOla({ predictions: [
    { place_id: 'a1', name: 'Toddy Hut', formatted_address: 'Alappuzha', geometry: { location: { lat: 9.49, lng: 76.33 } } },
    { place_id: 'b2', name: 'Dubai Bar', geometry: { location: { lat: 25.2, lng: 55.3 } } },
    { place_id: 'c3', description: 'No coords, Kochi' },
  ] }, 'TODDY_SHOP');
  assert.deepEqual(out.map((p) => p.placeId), ['a1']);
  assert.equal(out[0].type, 'TODDY_SHOP');
});

test('olaPlaces sends the site origin, dedupes and sorts by distance', async () => {
  const seen = [];
  const fetchImpl = async (url, init) => {
    seen.push({ url, origin: init.headers.Origin });
    return ola([
      { place_id: 'far', name: 'Far Bar', geometry: { location: { lat: 10.0, lng: 76.3 } } },
      { place_id: 'near', name: 'Near Bar', geometry: { location: { lat: 9.932, lng: 76.268 } } },
    ]);
  };
  const r = await olaPlaces({ env: { OLA_MAPS_KEY: 'k' }, origin: 'https://site.test', lat: 9.9312, lng: 76.2673, radiusKm: 15, category: 'bars', q: '', fetchImpl });
  assert.equal(seen.length, 4); // bar, pub, brewery, lounge bar
  assert.equal(seen[0].origin, 'https://site.test');
  assert.deepEqual(r.places.map((p) => p.placeId), ['near', 'far']);
});

test('olaPlaces reports a missing key and Ola refusals', async () => {
  assert.equal((await olaPlaces({ env: {}, origin: 'x', lat: 9.9, lng: 76.2, radiusKm: 5, category: 'all', q: '' })).error, 'NO_MAP_KEY');
  const r = await olaPlaces({ env: { OLA_MAPS_KEY: 'k' }, origin: 'x', lat: 9.9, lng: 76.2, radiusKm: 5, category: 'cafes', q: '',
    fetchImpl: async () => ({ ok: false, status: 403, text: async () => 'domain not allowed' }) });
  assert.equal(r.error, 'OLA_ERROR');
  assert.equal(r.olaStatus, 403);
});
