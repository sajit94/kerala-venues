// Check-in geofence: server-verified, exact location is never stored.
export const RADIUS_M = 200;
export const MAX_ACCURACY_M = 75;
export const COOLDOWN_MS = 12 * 3600 * 1000;

export function haversineM(lat1, lng1, lat2, lng2) {
  const R = 6371000, rad = (d) => (d * Math.PI) / 180;
  const a = Math.sin(rad(lat2 - lat1) / 2) ** 2 +
    Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(rad(lng2 - lng1) / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

// returns {ok, code}
export function verifyCheckIn({ venue, lat, lng, accuracy, lastCheckInAt, now = Date.now() }) {
  if (![lat, lng, accuracy].every(Number.isFinite)) return { ok: false, code: 'BAD_INPUT' };
  if (accuracy > MAX_ACCURACY_M) return { ok: false, code: 'POOR_ACCURACY' };
  if (lastCheckInAt && now - lastCheckInAt < COOLDOWN_MS) return { ok: false, code: 'COOLDOWN' };
  const d = haversineM(lat, lng, venue.lat, venue.lng);
  // allow GPS error: distance minus accuracy must be within radius
  if (d - accuracy > RADIUS_M) return { ok: false, code: 'TOO_FAR' };
  return { ok: true };
}
