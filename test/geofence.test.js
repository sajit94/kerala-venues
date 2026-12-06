import test from 'node:test';
import assert from 'node:assert/strict';
import { verifyCheckIn } from '../src/geofence.js';

const venue = { lat: 9.9658, lng: 76.2421 };

test('inside radius passes', () => {
  assert.equal(verifyCheckIn({ venue, lat: 9.9659, lng: 76.2421, accuracy: 10 }).ok, true);
});

test('far away fails', () => {
  assert.equal(verifyCheckIn({ venue, lat: 9.99, lng: 76.2421, accuracy: 10 }).code, 'TOO_FAR');
});

test('poor GPS accuracy fails', () => {
  assert.equal(verifyCheckIn({ venue, lat: 9.9658, lng: 76.2421, accuracy: 200 }).code, 'POOR_ACCURACY');
});

test('cooldown applies', () => {
  const now = Date.now();
  assert.equal(verifyCheckIn({ venue, lat: 9.9658, lng: 76.2421, accuracy: 10, lastCheckInAt: now - 1000, now }).code, 'COOLDOWN');
});
