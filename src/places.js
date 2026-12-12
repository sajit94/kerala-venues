// Venue discovery from Ola Maps (Places Text Search), called from the Worker so the key never fails on CORS and
// results can be cached and shared between visitors. Each map view runs the searches for the chosen categories
// (at most 6 calls), then every place is normalised, deduplicated and classified (public/categories.js).
import { CATEGORY, classifyVenue, isPremiumBevco, queriesFor } from '../public/categories.js';

// Older API names (?category=bars) still work.
export const LEGACY_CATEGORY = {
  all: [], bevco: ['bevco'], bars: ['bars', 'pubs', 'breweries', 'lounges'], toddy: ['kallu'], cafes: ['cafes'],
  restaurants: ['restaurants'], shops: ['mrp'],
};

// India's rough extent; places outside it are dropped.
export const inIndia = (lat, lng) => lat >= 6.5 && lat <= 35.7 && lng >= 68.0 && lng <= 97.5;

export function distanceKm(lat1, lng1, lat2, lng2) {
  const r = (d) => (d * Math.PI) / 180;
  const a = Math.sin(r(lat2 - lat1) / 2) ** 2 + Math.cos(r(lat1)) * Math.cos(r(lat2)) * Math.sin(r(lng2 - lng1) / 2) ** 2;
  return 6371.0088 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

// Map views are snapped to a grid so nearby visitors share one cached Ola result instead of each paying for it.
const RADII = [1, 2, 3, 5, 8, 12, 20, 30, 50];
export function snapView(lat, lng, radiusKm) {
  const r = RADII.find((x) => x >= radiusKm) ?? 50;
  const step = Math.max(0.005, r / 111 / 4);
  const snap = (v) => Number((Math.round(v / step) * step).toFixed(4));
  return { lat: snap(lat), lng: snap(lng), radiusKm: r };
}

// Ola's fields differ a little between endpoints, so read them defensively.
export function parseOla(json, foundBy) {
  return (json?.predictions ?? json?.results ?? []).map((p) => {
    const l = p.geometry?.location ?? p.location ?? null;
    const lat = Number(l?.lat), lng = Number(l?.lng);
    const placeId = p.place_id || p.reference;
    const name = p.name ?? p.structured_formatting?.main_text ?? p.description?.split(',')[0];
    if (!placeId || !name || !Number.isFinite(lat) || !Number.isFinite(lng) || !inIndia(lat, lng)) return null;
    const rating = Number(p.rating);
    const count = Number(p.user_ratings_total);
    const open = p.opening_hours?.open_now;
    return {
      placeId: String(placeId), name: String(name).slice(0, 100), lat, lng,
      address: String(p.formatted_address ?? p.vicinity ?? p.description ?? '').slice(0, 200),
      types: Array.isArray(p.types) ? p.types.map(String).slice(0, 12) : [],
      g_rating: p.rating != null && Number.isFinite(rating) ? rating : null,
      g_count: Number.isFinite(count) ? count : null,
      open_now: typeof open === 'boolean' ? open : null,
      price_level: Number.isInteger(p.price_level) ? p.price_level : null,
      foundBy: foundBy ? [foundBy] : [],
    };
  }).filter(Boolean);
}

// Turn a classified place into the venue object the browser shows.
export function toVenue(p, centre) {
  const c = classifyVenue({ name: p.name, address: p.address, types: p.types, foundBy: p.foundBy, key: `ola:${p.placeId}` });
  let type = c.primary ? CATEGORY[c.primary].dbType : null;
  if (type === 'BEVCO' && isPremiumBevco(p.name)) type = 'PREMIUM_BEVCO';
  return {
    ...p, foundBy: undefined, id: `ola:${p.placeId}`, source: 'ola',
    cats: c.cats, primary: c.primary, ambiguous: c.ambiguous,
    // Kept so an unclassified place still says what the person searched for, flagged as unconfirmed.
    type: type || (p.foundBy[0] ? CATEGORY[p.foundBy[0]].dbType : 'BAR'),
    distance_km: Number(distanceKm(centre.lat, centre.lng, p.lat, p.lng).toFixed(2)),
  };
}

export async function olaPlaces({ env, origin, lat, lng, radiusKm, cats = [], q, fetchImpl = fetch }) {
  if (!env.OLA_MAPS_KEY) return { error: 'NO_MAP_KEY', status: 503 };
  const plan = q ? [{ q, cat: null }] : queriesFor(cats);
  const headers = { Origin: origin, Referer: `${origin}/` }; // Ola checks the key's allowed domains against these
  const calls = await Promise.all(plan.map(async ({ q: input, cat }) => {
    const params = new URLSearchParams({
      input, location: `${lat},${lng}`, radius: String(Math.min(radiusKm, 50) * 1000), size: '20', api_key: env.OLA_MAPS_KEY,
    });
    try {
      const r = await fetchImpl(`https://api.olamaps.io/places/v1/textsearch?${params}`, { headers });
      if (!r.ok) return { status: r.status, detail: (await r.text()).slice(0, 200) };
      return { places: parseOla(await r.json(), cat) };
    } catch (e) {
      return { status: 0, detail: String(e?.message || e).slice(0, 200) };
    }
  }));
  const failed = calls.filter((c) => !c.places);
  if (failed.length === calls.length) {
    console.error('Ola place search failed', JSON.stringify(failed));
    return { error: 'OLA_ERROR', status: 502, olaStatus: failed[0].status, detail: failed[0].detail };
  }
  // Deduplicate: same Ola place id, or same name within 100 m. A place found by several searches keeps all of them
  // as evidence for classification.
  const byId = new Map();
  const merged = [];
  for (const c of calls) for (const p of c.places || []) {
    const same = byId.get(p.placeId)
      || merged.find((o) => o.name.toLowerCase() === p.name.toLowerCase() && distanceKm(o.lat, o.lng, p.lat, p.lng) < 0.1);
    if (same) {
      for (const f of p.foundBy) if (!same.foundBy.includes(f)) same.foundBy.push(f);
      if (!same.types.length) same.types = p.types;
      continue;
    }
    byId.set(p.placeId, p);
    merged.push(p);
  }
  const centre = { lat, lng };
  const places = merged
    .filter((p) => distanceKm(lat, lng, p.lat, p.lng) <= radiusKm * 1.1)
    .map((p) => toVenue(p, centre))
    // A text query (venue name search) keeps every hit; category searches drop places that match no category.
    .filter((v) => q || v.cats.length)
    .sort((a, b) => a.distance_km - b.distance_km);
  return { places, calls: plan.length };
}
