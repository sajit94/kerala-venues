// Venues come from Ola Maps (Places Text Search), called from the Worker so the key never fails on CORS and
// results can be cached. Places people have opened are also saved in D1 (for their page, chat and reviews);
// the saved row is matched back by Ola place id so ratings and chat carry over.

export const OLA_QUERIES = {
  all: [['bar', 'BAR'], ['pub', 'PUB'], ['cafe', 'CAFE'], ['wine shop', 'PRIVATE_SHOP']],
  bevco: [['bevco beverages outlet', 'BEVCO'], ['premium bevco', 'PREMIUM_BEVCO']],
  bars: [['bar', 'BAR'], ['pub', 'PUB'], ['brewery', 'PUB'], ['lounge bar', 'BAR']],
  toddy: [['toddy shop', 'TODDY_SHOP'], ['kallu shap', 'TODDY_SHOP']],
  cafes: [['cafe', 'CAFE']],
  restaurants: [['restaurant and bar', 'RESTAURANT']],
  shops: [['wine shop', 'PRIVATE_SHOP'], ['liquor store', 'PRIVATE_SHOP'], ['beer shop', 'PRIVATE_SHOP']],
};

// India's rough extent; places outside it are dropped.
const inIndia = (lat, lng) => lat >= 6.5 && lat <= 35.7 && lng >= 68.0 && lng <= 97.5;

function distanceKm(lat1, lng1, lat2, lng2) {
  const r = (d) => (d * Math.PI) / 180;
  const a = Math.sin(r(lat2 - lat1) / 2) ** 2 + Math.cos(r(lat1)) * Math.cos(r(lat2)) * Math.sin(r(lng2 - lng1) / 2) ** 2;
  return 6371.0088 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

// Ola's fields differ a little between endpoints, so read them defensively.
export function parseOla(json, type) {
  return (json?.predictions ?? json?.results ?? []).map((p) => {
    const l = p.geometry?.location ?? p.location ?? null;
    const lat = Number(l?.lat), lng = Number(l?.lng);
    const placeId = p.place_id || p.reference;
    const name = p.name ?? p.structured_formatting?.main_text ?? p.description?.split(',')[0];
    if (!placeId || !name || !Number.isFinite(lat) || !Number.isFinite(lng) || !inIndia(lat, lng)) return null;
    return {
      placeId: String(placeId), name: String(name).slice(0, 100), type, lat, lng,
      address: String(p.formatted_address ?? p.vicinity ?? p.description ?? '').slice(0, 200),
      g_rating: Number.isFinite(Number(p.rating)) ? Number(p.rating) : null,
    };
  }).filter(Boolean);
}

export async function olaPlaces({ env, origin, lat, lng, radiusKm, category, q, fetchImpl = fetch }) {
  if (!env.OLA_MAPS_KEY) return { error: 'NO_MAP_KEY', status: 503 };
  const list = OLA_QUERIES[category] || OLA_QUERIES.all;
  const queries = q ? [[q, list[0][1]]] : list;
  const headers = { Origin: origin, Referer: `${origin}/` }; // Ola checks the key's allowed domains against these
  const calls = await Promise.all(queries.map(async ([input, type]) => {
    const params = new URLSearchParams({
      input, location: `${lat},${lng}`, radius: String(Math.min(radiusKm, 50) * 1000), size: '20', api_key: env.OLA_MAPS_KEY,
    });
    try {
      const r = await fetchImpl(`https://api.olamaps.io/places/v1/textsearch?${params}`, { headers });
      if (!r.ok) return { status: r.status, detail: (await r.text()).slice(0, 200) };
      return { places: parseOla(await r.json(), type) };
    } catch (e) {
      return { status: 0, detail: String(e?.message || e).slice(0, 200) };
    }
  }));
  const failed = calls.filter((c) => !c.places);
  if (failed.length === calls.length) {
    console.error('Ola place search failed', JSON.stringify(failed));
    return { error: 'OLA_ERROR', status: 502, olaStatus: failed[0].status, detail: failed[0].detail };
  }
  const seen = new Set(), out = [];
  for (const c of calls) for (const p of c.places || []) {
    if (seen.has(p.placeId)) continue;
    const d = distanceKm(lat, lng, p.lat, p.lng);
    if (d > radiusKm) continue;
    if (out.some((o) => o.name.toLowerCase() === p.name.toLowerCase() && distanceKm(o.lat, o.lng, p.lat, p.lng) < 0.1)) continue;
    seen.add(p.placeId);
    out.push({ ...p, distance_km: Number(d.toFixed(1)) });
  }
  return { places: out.sort((a, b) => a.distance_km - b.distance_km) };
}

