const EARTH_RADIUS_KM = 6371.0088;

export const CATEGORY_GROUPS = Object.freeze({
  all: ['BEVCO', 'PREMIUM_BEVCO', 'PRIVATE_SHOP', 'BAR', 'PUB', 'TODDY_SHOP', 'CAFE', 'RESTAURANT', 'HOTEL', 'RESORT'],
  bevco: ['BEVCO', 'PREMIUM_BEVCO'],
  bars: ['BAR', 'PUB', 'HOTEL', 'RESORT'],
  toddy: ['TODDY_SHOP'],
  cafes: ['CAFE'],
  restaurants: ['RESTAURANT'],
  shops: ['PRIVATE_SHOP'],
});

export function haversineKm(lat1, lng1, lat2, lng2) {
  const toRadians = (degrees) => degrees * Math.PI / 180;
  const dLat = toRadians(lat2 - lat1);
  const dLng = toRadians(lng2 - lng1);
  const a = Math.min(1, Math.max(0, Math.sin(dLat / 2) ** 2
    + Math.cos(toRadians(lat1)) * Math.cos(toRadians(lat2)) * Math.sin(dLng / 2) ** 2));
  return 2 * EARTH_RADIUS_KM * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function bboxFor(lat, lng, radiusKm) {
  const latDelta = radiusKm / 111;
  const cosine = Math.cos(lat * Math.PI / 180);
  const lngDelta = Math.abs(cosine) < 1e-12 ? Infinity : radiusKm / (111 * Math.abs(cosine));
  const allLongitudes = lngDelta >= 180 || lng - lngDelta < -180 || lng + lngDelta > 180;

  return {
    minLat: Math.max(-90, lat - latDelta),
    maxLat: Math.min(90, lat + latDelta),
    minLng: allLongitudes ? -180 : lng - lngDelta,
    maxLng: allLongitudes ? 180 : lng + lngDelta,
  };
}

export function filterAndSort(rows, { lat, lng, radiusKm, types, q = '' }) {
  if (!Array.isArray(types) || types.length === 0) return [];
  const typeSet = new Set(types);
  const query = String(q || '').slice(0, 60).trim().toLowerCase();

  return rows
    .filter((row) => {
      if (!typeSet.has(row.type)) return false;
      if (query && !`${row.name || ''} ${row.name_ml || ''} ${row.address || ''}`.toLowerCase().includes(query)) return false;
      return true;
    })
    .map((row) => {
      const hasCoordinates = row.lat !== null && row.lat !== undefined
        && row.lng !== null && row.lng !== undefined && row.lat !== '' && row.lng !== ''
        && Number.isFinite(Number(row.lat)) && Number.isFinite(Number(row.lng));
      const distance = hasCoordinates ? haversineKm(lat, lng, Number(row.lat), Number(row.lng)) : null;
      return { row, distance };
    })
    .filter(({ distance }) => distance === null || distance <= radiusKm)
    .sort((a, b) => {
      if (a.distance === null) return b.distance === null ? 0 : 1;
      if (b.distance === null) return -1;
      return a.distance - b.distance;
    })
    .slice(0, 500)
    .map(({ row, distance }) => ({ ...row, distance_km: distance === null ? null : Number(distance.toFixed(1)) }));
}
