import test from 'node:test';
import assert from 'node:assert/strict';
import { bboxFor, CATEGORY_GROUPS, filterAndSort, haversineKm } from '../src/search.js';

const centre = { lat: 9.9312, lng: 76.2673 };
const venues = [
  { id: 1, name: 'Far bar', type: 'BAR', lat: 10.1, lng: 76.2673 },
  { id: 2, name: 'Near bar', type: 'BAR', lat: 9.95, lng: 76.2673 },
  { id: 3, name: 'Nearest bar', type: 'BAR', lat: 9.94, lng: 76.2673 },
];

test('keeps a point inside 15 km', () => {
  const result = filterAndSort(venues, { ...centre, radiusKm: 15, types: CATEGORY_GROUPS.bars });
  assert.ok(result.some((venue) => venue.id === 2));
});

test('drops a point outside the radius', () => {
  const result = filterAndSort(venues, { ...centre, radiusKm: 15, types: CATEGORY_GROUPS.bars });
  assert.ok(!result.some((venue) => venue.id === 1));
});

test('filters by exact distance before rounding the displayed distance', () => {
  const justOutside = {
    id: 4, name: 'Outside bar', type: 'BAR',
    lat: centre.lat + 15.04 / 111.195, lng: centre.lng
  };
  assert.ok(haversineKm(centre.lat, centre.lng, justOutside.lat, justOutside.lng) > 15);
  const result = filterAndSort([justOutside], { ...centre, radiusKm: 15, types: CATEGORY_GROUPS.bars });
  assert.deepEqual(result, []);
});

test('sorts results nearest first', () => {
  const result = filterAndSort(venues, { ...centre, radiusKm: 15, types: CATEGORY_GROUPS.bars });
  assert.deepEqual(result.map((venue) => venue.id), [3, 2]);
});

test('bounding box contains points around the whole circle', () => {
  const radiusKm = 15;
  const bounds = bboxFor(centre.lat, centre.lng, radiusKm);
  for (let bearing = 0; bearing < 360; bearing += 5) {
    const angularDistance = radiusKm / 6371.0088;
    const bearingRadians = bearing * Math.PI / 180;
    const lat1 = centre.lat * Math.PI / 180;
    const lng1 = centre.lng * Math.PI / 180;
    const lat2 = Math.asin(Math.sin(lat1) * Math.cos(angularDistance)
      + Math.cos(lat1) * Math.sin(angularDistance) * Math.cos(bearingRadians));
    const lng2 = lng1 + Math.atan2(
      Math.sin(bearingRadians) * Math.sin(angularDistance) * Math.cos(lat1),
      Math.cos(angularDistance) - Math.sin(lat1) * Math.sin(lat2),
    );
    const point = { lat: lat2 * 180 / Math.PI, lng: lng2 * 180 / Math.PI };
    assert.ok(point.lat >= bounds.minLat && point.lat <= bounds.maxLat);
    assert.ok(point.lng >= bounds.minLng && point.lng <= bounds.maxLng);
    assert.ok(haversineKm(centre.lat, centre.lng, point.lat, point.lng) <= radiusKm + 1e-8);
  }
});

test('an unknown category returns no venues', () => {
  const result = filterAndSort(venues, { ...centre, radiusKm: 15, types: CATEGORY_GROUPS.unknown });
  assert.deepEqual(result, []);
});

test('a query with no matches returns no venues', () => {
  const result = filterAndSort(venues, { ...centre, radiusKm: 15, types: CATEGORY_GROUPS.bars, q: 'coconut' });
  assert.deepEqual(result, []);
});
