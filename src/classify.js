// Maps OpenStreetMap tags to our venue types. Pure function, easy to test.
const BEVCO = /bevco|beverages\s*corporation|kerala\s*state\s*beverages|\bbevq\b|consumerfed/i;
const PREMIUM = /premium|elite/i;
const TODDY = /toddy|kallu|kalu|kal+u?\s*sh?a+p|shaap|shap\b/i;

export function classify(tags = {}) {
  const text = [tags.name, tags['name:en'], tags.operator, tags.brand].filter(Boolean).join(' ');
  const amenity = tags.amenity, shop = tags.shop;

  if (shop === 'alcohol' || shop === 'wine' || shop === 'beverages') {
    if (BEVCO.test(text)) return { type: PREMIUM.test(text) ? 'PREMIUM_BEVCO' : 'BEVCO', serves: 'TAKEAWAY' };
    if (TODDY.test(text)) return { type: 'TODDY_SHOP', serves: 'YES' };
    return { type: 'PRIVATE_SHOP', serves: 'TAKEAWAY' };
  }
  if (TODDY.test(text) && (amenity || shop || tags.name)) return { type: 'TODDY_SHOP', serves: 'YES' };
  if (amenity === 'pub') return { type: 'PUB', serves: 'YES' };
  if (amenity === 'bar' || amenity === 'biergarten') return { type: 'BAR', serves: 'YES' };
  if (amenity === 'cafe') return { type: 'CAFE', serves: tags.alcohol === 'yes' ? 'YES' : 'NO' };
  if (amenity === 'restaurant' && tags.alcohol === 'yes') return { type: 'RESTAURANT', serves: 'YES' };
  return null;
}

export function amenitiesFrom(tags = {}) {
  const a = [];
  if (tags.air_conditioning === 'yes') a.push('AC');
  if (tags.outdoor_seating === 'yes') a.push('Outdoor seating');
  if (tags.internet_access === 'wlan' || tags.internet_access === 'yes') a.push('Wi-Fi');
  if (tags.wheelchair === 'yes') a.push('Step-free');
  if (tags['payment:cards'] === 'yes' || tags['payment:credit_cards'] === 'yes') a.push('Card payment');
  if (tags.live_music === 'yes' || tags['live_music'] === 'yes') a.push('Live music');
  if (tags.takeaway === 'yes') a.push('Takeaway');
  return a;
}

export function toRow(el) {
  const t = el.tags || {};
  const c = classify(t);
  if (!c) return null;
  const lat = el.lat ?? el.center?.lat, lng = el.lon ?? el.center?.lon;
  if (typeof lat !== 'number' || typeof lng !== 'number') return null;
  const name = t.name || t['name:en'] || null;
  if (!name) return null; // unnamed places are not useful to travellers
  const addr = [t['addr:housenumber'], t['addr:street'], t['addr:suburb'] || t['addr:place'], t['addr:city']].filter(Boolean).join(', ');
  return {
    osm_id: `${el.type}/${el.id}`, name, name_ml: t['name:ml'] || null, type: c.type, lat, lng,
    address: addr || null, district: t['addr:district'] || null, phone: t.phone || t['contact:phone'] || null,
    website: t.website || t['contact:website'] || null, opening_hours: t.opening_hours || null,
    serves_alcohol: c.serves, amenities: JSON.stringify(amenitiesFrom(t)), source: 'osm'
  };
}
