// Signed guest tokens using Web Crypto (works in Workers and Node 22).
// Token = base64url(payload) + "." + base64url(HMAC-SHA256(payload)).
const enc = new TextEncoder();
const dec = new TextDecoder();
const TTL_MS = 30 * 864e5;

function b64u(bytes) {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function unb64u(str) {
  const pad = (4 - (str.length % 4)) % 4;
  const s = atob(str.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat(pad));
  return Uint8Array.from(s, (c) => c.charCodeAt(0));
}

function hmacKey(secret) {
  return crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
}

export async function makeToken(user, secret) {
  if (!secret) throw new Error('SITE_SECRET is not set');
  const p = b64u(enc.encode(JSON.stringify({ id: user.id, name: user.name, exp: Date.now() + TTL_MS })));
  const sig = await crypto.subtle.sign('HMAC', await hmacKey(secret), enc.encode(p));
  return `${p}.${b64u(new Uint8Array(sig))}`;
}

export async function readToken(token, secret) {
  if (!secret || !token || typeof token !== 'string') return null;
  const [p, s] = token.split('.');
  if (!p || !s) return null;
  try {
    const ok = await crypto.subtle.verify('HMAC', await hmacKey(secret), unb64u(s), enc.encode(p));
    if (!ok) return null;
    const payload = JSON.parse(dec.decode(unb64u(p)));
    return payload.exp > Date.now() ? payload : null;
  } catch {
    return null;
  }
}
