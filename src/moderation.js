// Chat moderation: content filter, rate limit, auto-mute.
const PHONE = /(\+?\d[\d\s\-().]{8,}\d)/;                 // phone numbers
const COORDS = /-?\d{1,3}\.\d{4,}\s*,\s*-?\d{1,3}\.\d{4,}/; // raw lat,lng
const LOCATION_SHARE = /(maps\.app\.goo\.gl|google\.[a-z.]+\/maps|share my (live )?location|live location)/i;
const SALES = /(home delivery|delivery available|discount|offer price|buy now|whatsapp)/i;
// Add words to block (lowercase), one per entry. Workers have no process.env by default.
const BLOCKLIST = [];

export function checkMessage(body) {
  if (!body || body.length > 500) return { ok: false, code: 'BAD_LENGTH' };
  if (PHONE.test(body)) return { ok: false, code: 'PHONE_NUMBER' };
  if (COORDS.test(body) || LOCATION_SHARE.test(body)) return { ok: false, code: 'LOCATION_SHARING' };
  if (SALES.test(body)) return { ok: false, code: 'PROMOTION' };
  const lower = body.toLowerCase();
  if (BLOCKLIST.some((w) => lower.includes(w))) return { ok: false, code: 'BLOCKED_CONTENT' };
  return { ok: true };
}

export class RateLimiter {
  constructor(max = 5, windowMs = 10_000) { this.max = max; this.windowMs = windowMs; this.hits = new Map(); }
  allow(key, now = Date.now()) {
    const arr = (this.hits.get(key) || []).filter((t) => now - t < this.windowMs);
    if (arr.length >= this.max) { this.hits.set(key, arr); return false; }
    arr.push(now); this.hits.set(key, arr); return true;
  }
}

// 3 reports from distinct users in 24h => 1 hour mute + admin queue
export const AUTO_MUTE_REPORTS = 3;
export const AUTO_MUTE_MS = 3600 * 1000;
