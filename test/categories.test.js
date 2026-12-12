import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyVenue, queriesFor, CATEGORIES, CITIES } from '../public/categories.js';

const ids = (r) => r.cats.map((c) => c.id);

test('BEVCO is recognised by name, including KSBC and the full corporation name', () => {
  for (const name of ['BEVCO Outlet Vyttila', 'KSBC Premium Counter', 'Kerala State Beverages Corporation', 'Beverages Corporation Outlet']) {
    const r = classifyVenue({ name, foundBy: ['mrp'] });
    assert.equal(r.primary, 'bevco', name);
    assert.ok(!ids(r).includes('mrp'), `${name} should not also be a generic liquor shop`);
  }
});

test('an Ola "bevco" search hit alone never labels a place BEVCO', () => {
  const r = classifyVenue({ name: 'Sree Krishna Stores', foundBy: ['bevco'] });
  assert.ok(!ids(r).includes('bevco'));
});

test('kallu / toddy shops, including Malayalam names', () => {
  for (const name of ['Kallu Shap Kumarakom', 'Toddy Shop No. 12', 'Mullapanthal Toddy Bar', 'കള്ളുഷാപ്പ്']) {
    const r = classifyVenue({ name, foundBy: [] });
    assert.equal(r.primary, 'kallu', name);
    assert.ok(!ids(r).includes('bars'));
  }
});

test('false friends are not bars, pubs or lounges', () => {
  assert.ok(!ids(classifyVenue({ name: 'Barbeque Nation', foundBy: ['bars'] })).includes('bars'));
  assert.ok(!ids(classifyVenue({ name: 'Kerala Bar Council', foundBy: ['bars'] })).includes('bars'));
  assert.ok(!ids(classifyVenue({ name: 'Plaza Premium Airport Lounge', foundBy: ['lounges'] })).includes('lounges'));
  assert.ok(!ids(classifyVenue({ name: 'Public Library', foundBy: [] })).includes('pubs'));
});

test('a brewery can also be a restaurant, and Ola types raise confidence', () => {
  const r = classifyVenue({ name: 'Toit Brewpub', types: ['restaurant', 'bar'], foundBy: ['breweries'] });
  assert.ok(ids(r).includes('breweries'));
  assert.ok(ids(r).includes('restaurants'));
  assert.equal(r.cats.find((c) => c.id === 'breweries').conf, 'high');
});

test('search intent alone gives a medium-confidence, flagged label', () => {
  const r = classifyVenue({ name: 'Hotel Grand Residency', foundBy: ['bars'] });
  assert.deepEqual(ids(r), ['bars']);
  assert.equal(r.cats[0].conf, 'medium');
  assert.equal(r.ambiguous, true);
});

test('query plan is deduplicated and capped', () => {
  const plan = queriesFor(['bars', 'pubs', 'cafes', 'mrp', 'bevco', 'kallu', 'breweries']);
  assert.equal(plan.length, 6);
  assert.equal(new Set(plan.map((p) => p.q)).size, 6);
  assert.deepEqual(queriesFor([]).map((p) => p.q), ['bar', 'pub', 'cafe', 'wine shop']);
});

test('all required categories and cities exist', () => {
  const want = ['bars', 'pubs', 'cafes', 'mrp', 'bevco', 'kallu', 'restaurants', 'nightclubs', 'lounges', 'rooftop', 'breweries', 'live', 'entertainment', 'nearby', 'favorites'];
  assert.deepEqual(CATEGORIES.map((c) => c.id), want);
  for (const c of ['Bengaluru', 'Mumbai', 'Delhi NCR', 'Hyderabad', 'Chennai', 'Pune', 'Goa', 'Kochi', 'Thiruvananthapuram', 'Kolkata', 'Ahmedabad', 'Jaipur', 'Chandigarh', 'Mysuru', 'Mangaluru', 'Coimbatore']) {
    assert.ok(CITIES.some((x) => x.name === c), c);
  }
});
