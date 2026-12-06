import test from 'node:test';
import assert from 'node:assert/strict';
import { classify, toRow } from '../src/classify.js';

test('BEVCO outlet', () => assert.equal(classify({ shop: 'alcohol', name: 'Kerala State Beverages Corporation Outlet' }).type, 'BEVCO'));
test('Premium BEVCO', () => assert.equal(classify({ shop: 'alcohol', name: 'BEVCO Premium Counter' }).type, 'PREMIUM_BEVCO'));
test('private shop', () => assert.equal(classify({ shop: 'wine', name: 'Cheers Wines' }).type, 'PRIVATE_SHOP'));
test('toddy shop', () => assert.equal(classify({ amenity: 'bar', name: 'Kuttanad Kallu Shaap' }).type, 'TODDY_SHOP'));
test('bar, pub, cafe', () => {
  assert.equal(classify({ amenity: 'bar', name: 'X' }).type, 'BAR');
  assert.equal(classify({ amenity: 'pub', name: 'X' }).type, 'PUB');
  assert.equal(classify({ amenity: 'cafe', name: 'X' }).serves, 'NO');
});
test('plain restaurant ignored', () => assert.equal(classify({ amenity: 'restaurant', name: 'X' }), null));
test('unnamed place skipped', () => assert.equal(toRow({ type: 'node', id: 1, lat: 9, lon: 76, tags: { amenity: 'bar' } }), null));
test('way uses center', () => {
  const r = toRow({ type: 'way', id: 5, center: { lat: 9.9, lon: 76.2 }, tags: { amenity: 'pub', name: 'P' } });
  assert.equal(r.osm_id, 'way/5'); assert.equal(r.lat, 9.9);
});
