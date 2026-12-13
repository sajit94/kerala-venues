// Night Out India: map-first venue discovery. ES module, no build step.
// Flow: full map → pick a city or category → 50/50 map + list → full-screen venue page → Back restores everything.
import {
  CATEGORIES, CATEGORY, REAL_CATEGORIES, DEFAULT_CATS, TYPE_TO_CAT, CITIES, INDIA_VIEW, classifyVenue, isPremiumBevco,
} from '/categories.js';

const $ = (s, root = document) => root.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const isInIndia = (lat, lng) => lat >= 6.5 && lat <= 35.7 && lng >= 68.0 && lng <= 97.5;
function km(a, b) {
  const r = (d) => d * Math.PI / 180;
  const x = Math.sin(r(b.lat - a.lat) / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(r(b.lng - a.lng) / 2) ** 2;
  return 6371.0088 * 2 * Math.atan2(Math.sqrt(x), Math.sqrt(1 - x));
}
const store = {
  get(k, fallback, s = localStorage) { try { const v = s.getItem(k); return v === null ? fallback : JSON.parse(v); } catch { return fallback; } },
  set(k, v, s = localStorage) { try { s.setItem(k, JSON.stringify(v)); } catch {} },
};

const MIN_DISCOVER_ZOOM = 10; // below this the view is too wide for useful venue results
const NEARBY_KM = 2;
const OLA_STYLES = {
  dark: 'https://api.olamaps.io/tiles/vector/v1/styles/default-dark-standard/style.json',
  light: 'https://api.olamaps.io/tiles/vector/v1/styles/default-light-standard/style.json',
};
const LINGO = {
  kallu: 'A kallu shaap (toddy shop) is a licensed local shop that serves fresh palm toddy, usually with spicy Kerala food. Food, seating and hours vary from shop to shop.',
  bevco: 'BEVCO (Kerala State Beverages Corporation) outlets are state-run shops that sell bottled liquor to take away. You cannot drink at the outlet. Premium outlets are self-service with a wider range.',
  mrp: 'A licensed retail liquor or beer shop, for take-away only. Prices and rules are set by each state.',
};

// Everything the discovery screen needs to come back to exactly where it was.
const saved = store.get('nv_discover', {}, sessionStorage);
const state = {
  cats: new Set((saved.cats || []).filter((id) => CATEGORY[id])),
  q: saved.q || '',
  sort: saved.sort || 'relevance',
  filters: { open: false, rated: false, within: 0, text: '', ...(saved.filters || {}) },
  panelOpen: !!saved.panelOpen,
  view: saved.view || null,
  venues: new Map(), // key -> venue, deduplicated across map moves
  coverage: [], // areas already searched: { lat, lng, r, cats, q }
  user: null, // live location, memory only
  map: null, olaMaps: null, mapLoaded: false, markers: [], userMarker: null,
  selectedKey: null, listLimit: 40, loading: 0, lastError: '',
  favorites: new Map(store.get('nv_favorites', [])),
  theme: document.documentElement.dataset.theme || 'dark',
  token: localStorage.getItem('kv_token'), name: localStorage.getItem('kv_name'), ws: null,
  routeKey: null, activeVenueId: null, currentVenue: null, detailFrom: null,
};
if (/^(127\.0\.0\.1|localhost)$/.test(location.hostname)) window.__nv = state; // local testing only
const keyOf = (v) => (v.placeId ? `p:${v.placeId}` : `id:${v.id}`);

function persist() {
  const c = state.map?.getCenter();
  store.set('nv_discover', {
    cats: [...state.cats], q: state.q, sort: state.sort, filters: state.filters, panelOpen: state.panelOpen,
    // Map view only (3 decimals), kept for this tab so Back/reload lands on the same view. Not a location history.
    view: c ? { lat: +c.lat.toFixed(3), lng: +c.lng.toFixed(3), zoom: +state.map.getZoom().toFixed(2) } : state.view,
  }, sessionStorage);
}

// ---------- age gate (unchanged behaviour: guest session for chat and reviews) ----------
const gate = $('#gate'), age = $('#age'), consent = $('#consent'), go = $('#go');
function syncGate() { const ok = age.checked && consent.checked; go.disabled = !ok; go.textContent = ok ? "Let's go" : 'Tick both to go'; }
age.onchange = consent.onchange = syncGate;
go.onclick = async () => {
  const status = $('#gate-status');
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10000);
  go.disabled = true; go.textContent = 'Checking…'; status.textContent = '';
  try {
    const r = await fetch('/api/guest', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ageConfirmed: true, consent: true }), signal: controller.signal,
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.token) throw new Error('Could not start a session. You can still browse.');
    state.token = j.token; state.name = j.name;
    localStorage.setItem('kv_token', j.token); localStorage.setItem('kv_name', j.name);
    gate.classList.add('hide');
    if (state.currentVenue || state.activeVenueId === '0') { $('#msgs')?.replaceChildren(); startChat(state.currentVenue || { id: 0 }); }
  } catch (e) {
    status.textContent = e.name === 'AbortError' ? 'Session setup timed out. You can still browse.' : e.message;
    setTimeout(() => gate.classList.add('hide'), 1800);
  } finally { clearTimeout(timeout); syncGate(); }
};
if (state.token) gate.classList.add('hide');
function requireSignIn(message) {
  state.token = null; state.name = null;
  localStorage.removeItem('kv_token'); localStorage.removeItem('kv_name');
  syncGate(); $('#gate-status').textContent = message; gate.classList.remove('hide');
}

// ---------- theme ----------
function applyTheme(theme) {
  state.theme = theme;
  document.documentElement.dataset.theme = theme;
  document.querySelector('meta[name=theme-color]').content = theme === 'dark' ? '#0E0E16' : '#F7F5F0';
  store.set('nv_theme', theme);
  try { localStorage.setItem('nv_theme', theme); } catch {}
}
$('#theme-btn').onclick = () => {
  applyTheme(state.theme === 'dark' ? 'light' : 'dark');
  if (state.map && state.mapLoaded) { try { state.map.setStyle(OLA_STYLES[state.theme]); } catch (e) { console.error(e); } }
};

// ---------- categories ----------
const chips = $('#chips');
function renderChips() {
  const any = state.cats.size > 0 || state.q;
  chips.innerHTML = CATEGORIES.map((c) => `<button class="chip" type="button" data-cat="${c.id}" aria-pressed="${state.cats.has(c.id)}" style="--c:${c.color}">
      <span class="chip-ico" aria-hidden="true">${c.icon}</span>${esc(c.short || c.label)}</button>`).join('')
    + (state.q ? `<button class="chip q-chip" type="button" data-clear-q aria-label="Remove name search">“${esc(state.q)}” ✕</button>` : '')
    + (any ? '<button class="chip clear" type="button" data-clear>Clear</button>' : '');
}
chips.addEventListener('click', (e) => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.hasAttribute('data-clear')) { state.cats.clear(); state.q = ''; state.panelOpen = false; return afterFilterChange(); }
  if (b.hasAttribute('data-clear-q')) { state.q = ''; return afterFilterChange(); }
  const id = b.dataset.cat;
  if (state.cats.has(id)) state.cats.delete(id); else state.cats.add(id);
  if (id === 'nearby' && state.cats.has('nearby')) {
    if (state.user) state.map?.flyTo({ center: [state.user.lng, state.user.lat], zoom: 14.5 });
    else requestLocation({ recentre: true });
  }
  if (id === 'favorites' && state.cats.has('favorites') && state.favorites.size && state.map) fitTo([...state.favorites.values()]);
  if (state.cats.size) state.panelOpen = true;
  b.animate?.([{ transform: 'scale(.92)' }, { transform: 'scale(1)' }], { duration: 180, easing: 'ease-out' });
  afterFilterChange();
});
function afterFilterChange() {
  state.listLimit = 40;
  renderChips(); setPanel(state.panelOpen); persist();
  discover();
}

// ---------- layout: full map <-> 50/50 split ----------
const app = $('#app');
function setPanel(open) {
  state.panelOpen = open;
  app.classList.toggle('split', open);
  $('#list-pill').hidden = open || !state.mapLoaded;
  if (open) $('#preview').hidden = true;
}
$('#panel-close').onclick = () => { setPanel(false); persist(); render(); };
$('#list-pill').onclick = () => { setPanel(true); persist(); render(); };
// Keep the map sized to its box while the split animates (Ola/MapLibre needs resize() on container changes).
new ResizeObserver(() => state.map?.resize()).observe($('#map'));

// ---------- map ----------
const configReady = fetch('/api/config').then((r) => r.json()).catch(() => ({ olaKey: null }));

function status(msg, { error = false, sticky = false } = {}) {
  const el = $('#map-status');
  el.textContent = msg || ''; el.hidden = !msg; el.classList.toggle('error', error);
  clearTimeout(status.t);
  if (msg && !sticky) status.t = setTimeout(() => { el.hidden = true; }, 5000);
}

async function initMap() {
  const { olaKey } = await configReady;
  state.olaKey = olaKey;
  if (!olaKey) { status('The map is off until the Ola Maps key is set on the server.', { error: true, sticky: true }); return; }
  if (typeof window.OlaMaps !== 'function') { status('The Ola map script did not load. Check your connection.', { error: true, sticky: true }); return; }
  state.olaMaps = new window.OlaMaps({ apiKey: olaKey });
  const v = state.view && isInIndia(state.view.lat, state.view.lng) ? state.view : INDIA_VIEW;
  state.map = await state.olaMaps.init({
    container: 'map', style: OLA_STYLES[state.theme], center: [v.lng, v.lat], zoom: v.zoom,
    maxBounds: [[60.0, 2.0], [104.0, 40.0]],
  });
  const m = state.map;
  try { m.dragRotate?.disable(); m.touchZoomRotate?.disableRotation(); m.touchPitch?.disable(); m.setMinZoom?.(3.5); } catch {}
  let lastMapError = '';
  m.on('error', (e) => {
    const st = e?.error?.status;
    lastMapError = `${st ? `error ${st}` : 'error'}: ${e?.error?.message || 'unknown'}`.slice(0, 160);
    console.error('Map error', e?.error);
    if (st === 401 || st === 403) status(`Ola Maps refused the key (${st}). Add ${location.host} to the key's allowed domains in Krutrim Cloud.`, { error: true, sticky: true });
  });
  setTimeout(() => { if (!state.mapLoaded) status(`The Ola map did not load. ${lastMapError}`, { error: true, sticky: true }); }, 12000);
  m.on('load', () => {
    state.mapLoaded = true;
    setPanel(state.panelOpen);
    discover();
  });
  m.on('moveend', () => { persist(); scheduleDiscover(); updateCityName(); });
  m.on('click', () => select(null));
}

$('#zoom-in').onclick = () => state.map?.zoomIn();
$('#zoom-out').onclick = () => state.map?.zoomOut();
$('#locate').onclick = () => requestLocation({ recentre: true });

function fitTo(list) {
  const pts = list.filter((v) => Number.isFinite(+v.lat) && Number.isFinite(+v.lng));
  if (!pts.length || !state.map) return;
  const lngs = pts.map((p) => +p.lng), lats = pts.map((p) => +p.lat);
  state.map.fitBounds([[Math.min(...lngs) - 0.01, Math.min(...lats) - 0.01], [Math.max(...lngs) + 0.01, Math.max(...lats) + 0.01]], { padding: 60, maxZoom: 15 });
}

function updateCityName() {
  if (!state.map) return;
  const c = state.map.getCenter(), z = state.map.getZoom();
  let best = null, d = Infinity;
  for (const city of CITIES) { const x = km(c, city); if (x < d) { d = x; best = city; } }
  $('#city-name').textContent = z < 7 || !best || d > 60 ? (z < 7 ? 'All India' : 'This area') : best.name;
  const hint = $('#city-hint');
  const wide = z < MIN_DISCOVER_ZOOM && !state.cats.has('favorites');
  hint.hidden = !wide;
  if (wide) {
    hint.innerHTML = `<p><b>Where are you heading?</b> Pick a city or zoom in to see venues.</p>
      <div class="hint-cities">${CITIES.slice(0, 10).map((x) => `<button type="button" data-city="${esc(x.name)}">${esc(x.name)}</button>`).join('')}
      <button type="button" data-more-cities>More…</button></div>`;
  }
}
$('#city-hint').addEventListener('click', (e) => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.hasAttribute('data-more-cities')) return openCities();
  goToCity(CITIES.find((x) => x.name === b.dataset.city));
});

// ---------- cities ----------
const citySheet = $('#city-sheet');
$('#city-list').innerHTML = CITIES.map((c) => `<button type="button" data-city="${esc(c.name)}"><b>${esc(c.name)}</b><small>${esc(c.state)}</small></button>`).join('');
function openCities() { citySheet.hidden = false; requestAnimationFrame(() => citySheet.classList.add('open')); }
function closeCities() { citySheet.classList.remove('open'); setTimeout(() => { citySheet.hidden = true; }, 200); }
$('#city-btn').onclick = openCities;
citySheet.addEventListener('click', (e) => {
  if (e.target.closest('[data-close]')) return closeCities();
  const b = e.target.closest('[data-city]');
  if (b) { goToCity(CITIES.find((x) => x.name === b.dataset.city)); closeCities(); }
});
$('#city-locate').onclick = () => { closeCities(); requestLocation({ recentre: true }); };
function goToCity(city) {
  if (!city) return;
  store.set('nv_city', city.name);
  if (state.map) state.map.flyTo({ center: [city.lng, city.lat], zoom: 12.5, speed: 1.6 });
  status(`Showing ${city.name}`);
}

// ---------- search: cities instantly, then Ola places (autocomplete) ----------
const qInput = $('#q'), results = $('#results');
let acTimer = null, acCtl = null;
qInput.addEventListener('input', () => {
  const q = qInput.value.trim();
  $('#q-clear').hidden = !q;
  clearTimeout(acTimer);
  if (!q) { results.hidden = true; return; }
  showResults(q, null);
  if (q.length >= 3) acTimer = setTimeout(() => autocomplete(q), 350);
});
qInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') { e.preventDefault(); results.querySelector('button')?.click(); }
  if (e.key === 'Escape') { results.hidden = true; qInput.blur(); }
});
$('#q-clear').onclick = () => { qInput.value = ''; $('#q-clear').hidden = true; results.hidden = true; qInput.focus(); };
document.addEventListener('click', (e) => { if (!e.target.closest('.map-top')) results.hidden = true; });

async function autocomplete(q) {
  if (!state.olaKey) return;
  acCtl?.abort(); acCtl = new AbortController();
  $('#spin').hidden = false;
  try {
    const c = state.map?.getCenter() || { lat: INDIA_VIEW.lat, lng: INDIA_VIEW.lng };
    const r = await fetch(`https://api.olamaps.io/places/v1/autocomplete?input=${encodeURIComponent(q)}&location=${c.lat},${c.lng}&api_key=${encodeURIComponent(state.olaKey)}`, { signal: acCtl.signal });
    const j = await r.json();
    const places = (j?.predictions ?? []).slice(0, 6).map((p) => ({
      name: p.structured_formatting?.main_text ?? p.description, sub: p.structured_formatting?.secondary_text ?? '',
      full: p.description, lat: p.geometry?.location?.lat ?? null, lng: p.geometry?.location?.lng ?? null,
    }));
    if (qInput.value.trim() === q) showResults(q, places);
  } catch (e) { if (e.name !== 'AbortError') showResults(q, []); } finally { $('#spin').hidden = true; }
}

let lastPlaces = [];
function showResults(q, places) {
  const ql = q.toLowerCase();
  const cities = CITIES.filter((c) => c.name.toLowerCase().includes(ql) || c.state.toLowerCase().includes(ql)).slice(0, 4);
  const cats = REAL_CATEGORIES.filter((c) => c.label.toLowerCase().includes(ql) || c.id.includes(ql)).slice(0, 3);
  if (places) lastPlaces = places;
  results.innerHTML = [
    `<button type="button" data-venue-q role="option"><b>🔎 Venues named “${esc(q)}”</b><small>in this map area</small></button>`,
    cats.length ? `<div class="hd">Categories</div>${cats.map((c) => `<button type="button" data-cat="${c.id}" role="option">${c.icon} <b>${esc(c.label)}</b></button>`).join('')}` : '',
    cities.length ? `<div class="hd">Cities</div>${cities.map((c) => `<button type="button" data-city="${esc(c.name)}" role="option">📍 <b>${esc(c.name)}</b> <small>${esc(c.state)}</small></button>`).join('')}` : '',
    places === null && q.length >= 3 ? '<div class="hd">Places · searching…</div>' : '',
    lastPlaces.length && places !== null ? `<div class="hd">Places</div>${lastPlaces.map((p, i) => `<button type="button" data-place="${i}" role="option"><b>${esc(p.name)}</b><small>${esc(p.sub)}</small></button>`).join('')}` : '',
  ].join('');
  results.hidden = false;
}
results.addEventListener('click', async (e) => {
  const b = e.target.closest('button'); if (!b) return;
  results.hidden = true; qInput.blur();
  if (b.hasAttribute('data-venue-q')) {
    state.q = qInput.value.trim().slice(0, 60); state.panelOpen = true;
    qInput.value = ''; $('#q-clear').hidden = true;
    return afterFilterChange();
  }
  if (b.dataset.cat) { state.cats.add(b.dataset.cat); state.panelOpen = true; qInput.value = ''; return afterFilterChange(); }
  if (b.dataset.city) { goToCity(CITIES.find((x) => x.name === b.dataset.city)); qInput.value = b.dataset.city; return; }
  const p = lastPlaces[Number(b.dataset.place)];
  if (!p) return;
  qInput.value = p.name;
  let { lat, lng } = p;
  if (lat == null && state.olaKey) {
    try {
      const r = await fetch(`https://api.olamaps.io/places/v1/geocode?address=${encodeURIComponent(p.full || p.name)}&api_key=${encodeURIComponent(state.olaKey)}`);
      const g = (await r.json())?.geocodingResults?.[0]?.geometry?.location;
      if (g) ({ lat, lng } = g);
    } catch {}
  }
  if (lat != null && state.map) state.map.flyTo({ center: [lng, lat], zoom: 14.5 });
  else status('Could not find that place on the map.', { error: true });
});

// ---------- discovery: search the visible map area, only for what hasn't been searched yet ----------
let discoverTimer = null, discoverCtl = null;
function scheduleDiscover() { clearTimeout(discoverTimer); discoverTimer = setTimeout(discover, 450); }

function fetchCats() {
  const real = [...state.cats].filter((id) => !CATEGORY[id].virtual);
  if (real.length) return real;
  if (state.cats.size && !state.cats.has('nearby')) return []; // only Favorites picked: nothing to fetch
  return DEFAULT_CATS;
}
function viewArea() {
  if (!state.map) return null;
  const c = state.map.getCenter(), b = state.map.getBounds(), ne = b.getNorthEast();
  return { lat: c.lat, lng: c.lng, r: Math.min(50, Math.max(1, km(c, { lat: ne.lat, lng: ne.lng }) * 0.9)), zoom: state.map.getZoom() };
}
// An earlier search covers this view when its circle contains the view and it was at a similar scale
// (zooming in on a city searches again to get the local places a wide search can't return).
const covers = (cv, a) => km(cv, a) + a.r <= cv.r * 1.05 + 0.2 && cv.r <= Math.max(3, a.r * 2.5);

async function discover() {
  updateCityName();
  const a = viewArea();
  if (!a) return render();
  if (a.zoom < MIN_DISCOVER_ZOOM || !isInIndia(a.lat, a.lng)) return render();
  const want = fetchCats();
  const missing = state.q
    ? (state.coverage.some((cv) => cv.q === state.q.toLowerCase() && covers(cv, a)) ? [] : ['q'])
    : want.filter((cat) => !state.coverage.some((cv) => !cv.q && cv.cats.includes(cat) && covers(cv, a)));
  if (!missing.length) return render();
  discoverCtl?.abort(); discoverCtl = new AbortController();
  const params = new URLSearchParams({ lat: a.lat.toFixed(5), lng: a.lng.toFixed(5), radius: a.r.toFixed(1) });
  if (state.q) params.set('q', state.q); else params.set('cats', missing.join(','));
  state.loading++; state.lastError = ''; render();
  try {
    const r = await fetch(`/api/places?${params}`, { signal: discoverCtl.signal });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) {
      state.lastError = j.error === 'NO_MAP_KEY' ? 'Venues come from Ola Maps, and the Ola Maps key is not set on this site yet.'
        : j.error === 'OLA_ERROR' ? `Ola Maps refused the venue search (error ${j.olaStatus || 'unknown'}). ${[401, 403].includes(j.olaStatus) ? `Add ${location.host} to the key's allowed domains in Krutrim Cloud.` : 'Try again in a moment.'}`
          : `Could not load venues (${r.status}). Try again in a moment.`;
      console.error('Place search failed', j);
    } else {
      state.coverage.push({ lat: j.centre.lat, lng: j.centre.lng, r: j.radiusKm, cats: state.q ? [] : missing, q: state.q ? state.q.toLowerCase() : null });
      if (state.coverage.length > 60) state.coverage.splice(0, state.coverage.length - 60);
      for (const v of j.venues) mergeVenue(v, state.q);
      trimCache();
    }
  } catch (e) {
    if (e.name !== 'AbortError') { state.lastError = 'Could not load venues. Check your connection.'; console.error(e); }
  } finally { state.loading--; render(); }
}

function mergeVenue(v, fromQ) {
  const k = keyOf(v);
  const old = state.venues.get(k);
  if (!old) { state.venues.set(k, { ...v, fromQ: fromQ ? [fromQ.toLowerCase()] : [] }); return; }
  // Same place found by another search: keep the strongest evidence for each category.
  const cats = new Map(old.cats.map((c) => [c.id, c]));
  for (const c of v.cats || []) if (!cats.has(c.id) || cats.get(c.id).score < c.score) cats.set(c.id, c);
  const merged = [...cats.values()].sort((x, y) => y.score - x.score);
  Object.assign(old, { ...v, id: typeof old.id === 'number' ? old.id : v.id, cats: merged, primary: merged[0]?.id ?? v.primary,
    ambiguous: !merged.length || merged[0].conf === 'medium' });
  if (fromQ && !old.fromQ.includes(fromQ.toLowerCase())) old.fromQ.push(fromQ.toLowerCase());
}
function trimCache() {
  if (state.venues.size <= 900) return;
  const c = state.map.getCenter();
  const far = [...state.venues.entries()].sort((a, b) => km(c, b[1]) - km(c, a[1])).slice(0, state.venues.size - 700);
  for (const [k] of far) if (!state.favorites.has(k)) state.venues.delete(k);
}

// ---------- which venues to show ----------
function distanceOf(v) {
  const from = state.user || (state.map ? state.map.getCenter() : null);
  return from ? km(from, v) : null;
}
function visibleVenues() {
  const real = [...state.cats].filter((id) => !CATEGORY[id].virtual);
  const wantFav = state.cats.has('favorites'), wantNear = state.cats.has('nearby');
  const bounds = state.map?.getBounds();
  const inView = (v) => !bounds || bounds.contains([+v.lng, +v.lat]);
  const out = new Map();
  if (state.map && state.map.getZoom() >= MIN_DISCOVER_ZOOM) {
    for (const [k, v] of state.venues) {
      if (!inView(v)) continue;
      if (state.q) { if (v.fromQ.includes(state.q.toLowerCase()) || v.name.toLowerCase().includes(state.q.toLowerCase())) out.set(k, v); continue; }
      const ids = (v.cats || []).map((c) => c.id);
      const near = state.user && km(state.user, v) <= NEARBY_KM;
      let ok;
      if (real.length) ok = ids.some((id) => real.includes(id)) && (!wantNear || near);
      else if (wantNear) ok = (ids.length > 0 || v.source === 'user') && near;
      else ok = !state.cats.size && (ids.length > 0 || v.source === 'user'); // nothing picked: everything; only Favorites: none here
      if (ok) out.set(k, v);
    }
  }
  if (wantFav) for (const [k, f] of state.favorites) out.set(k, state.venues.get(k) || f);
  let list = [...out.entries()].map(([k, v]) => ({ ...v, key: k, dist: distanceOf(v) }));
  const f = state.filters;
  if (f.text) list = list.filter((v) => `${v.name} ${v.address || ''}`.toLowerCase().includes(f.text.toLowerCase()));
  if (f.open) list = list.filter((v) => v.open_now === true);
  if (f.rated) list = list.filter((v) => ratingOf(v) >= 4);
  if (f.within) list = list.filter((v) => v.dist !== null && v.dist <= f.within);
  const conf = (v) => (v.cats?.[0]?.conf === 'high' || v.cats?.[0]?.conf === 'manual' ? 1 : 0);
  const sorters = {
    relevance: (a, b) => conf(b) - conf(a) || (ratingOf(b) >= 4) - (ratingOf(a) >= 4) || (a.dist ?? 1e9) - (b.dist ?? 1e9),
    nearest: (a, b) => (a.dist ?? 1e9) - (b.dist ?? 1e9),
    rating: (a, b) => (ratingOf(b) ?? -1) - (ratingOf(a) ?? -1) || (a.dist ?? 1e9) - (b.dist ?? 1e9),
    name: (a, b) => a.name.localeCompare(b.name),
  };
  return list.sort(sorters[state.sort] || sorters.relevance);
}
function ratingOf(v) {
  if (v.u_rating != null) return Number(v.u_rating);
  if (v.g_rating != null) return Number(v.g_rating);
  return null;
}
function ratingText(v) {
  if (v.u_rating != null) return `★ ${Number(v.u_rating).toFixed(1)} · ${v.u_count || 0} here`;
  if (v.g_rating != null) return `★ ${Number(v.g_rating).toFixed(1)}${v.g_count ? ` (${v.g_count})` : ''} · ${v.source === 'ola' || String(v.id).startsWith('ola:') ? 'Ola Maps' : 'Google'}`;
  return '';
}
const catOf = (v) => CATEGORY[v.primary] || CATEGORY[TYPE_TO_CAT[v.type]] || CATEGORY.bars;
const distText = (v) => (v.dist == null ? '' : v.dist < 1 ? `${Math.round(v.dist * 1000)} m` : `${v.dist.toFixed(1)} km`);
function locality(v) {
  const parts = String(v.address || '').split(',').map((s) => s.trim()).filter(Boolean);
  if (parts.length >= 3) return parts.slice(-3, -1).join(', ').replace(/\b\d{6}\b/, '').trim();
  return parts.slice(-2).join(', ');
}
function badges(v, max = 3) {
  const list = (v.cats || []).slice(0, max).map((c) => {
    const cat = CATEGORY[c.id];
    const label = c.id === 'bevco' && isPremiumBevco(v.name) ? 'Premium BEVCO' : (cat.short || cat.label);
    return `<span class="badge" style="--c:${cat.color}" title="${c.conf === 'medium' ? 'Likely: from the Ola Maps search, not confirmed' : 'Confirmed by name or place type'}">${cat.icon} ${esc(label)}${c.conf === 'medium' ? '<i>?</i>' : ''}</span>`;
  });
  if (!list.length) list.push('<span class="badge muted">Category unconfirmed</span>');
  if (v.source === 'user' && !v.verified) list.push('<span class="badge muted">Added by a traveller</span>');
  return list.join('');
}

// ---------- render: markers, list, pill ----------
let lastVisible = [];
function render() {
  const list = visibleVenues();
  lastVisible = list;
  renderMarkers(list);
  renderList(list);
  const wide = !state.map || state.map.getZoom() < MIN_DISCOVER_ZOOM;
  const pill = $('#list-pill');
  pill.innerHTML = state.loading ? '<span class="spin"></span> Finding venues…'
    : wide ? '' : `☰ ${list.length} ${list.length === 1 ? 'place' : 'places'} here · Show list`;
  pill.hidden = state.panelOpen || !state.mapLoaded || (wide && !state.loading);
  if (state.lastError) status(state.lastError, { error: true, sticky: true });
  else if ($('#map-status').classList.contains('error') && state.mapLoaded) status('');
  $('#f-open').hidden = !list.some((v) => v.open_now !== null && v.open_now !== undefined) && !state.filters.open;
  $('#f-rated').hidden = !list.some((v) => ratingOf(v) !== null) && !state.filters.rated;
}

function pinEl(v) {
  const cat = catOf(v);
  const el = document.createElement('div');
  el.className = 'pinwrap';
  el.innerHTML = `<div class="pin${state.selectedKey === v.key ? ' sel' : ''}${v.ambiguous ? ' unsure' : ''}" style="--c:${cat.color}"><span>${cat.icon}</span></div>`;
  el.title = v.name;
  el.tabIndex = 0;
  el.setAttribute('role', 'button');
  el.setAttribute('aria-label', `${v.name}, ${cat.label}`);
  el.addEventListener('click', (e) => { e.stopPropagation(); select(v.key, { from: 'map' }); });
  el.addEventListener('keydown', (e) => { if (e.key === 'Enter') select(v.key, { from: 'map' }); });
  return el;
}
function renderMarkers(list) {
  if (!state.map || !state.olaMaps) return;
  for (const m of state.markers) m.remove();
  state.markers = [];
  state.markerByKey = new Map();
  // Simple screen-space clustering: venues closer than ~52 px share one bubble (off when zoomed right in).
  const z = state.map.getZoom();
  const cell = z >= 16 ? 0 : 52;
  const groups = new Map();
  for (const v of list) {
    if (!Number.isFinite(+v.lat)) continue;
    if (!cell || v.key === state.selectedKey) { groups.set(`s:${v.key}`, [v]); continue; }
    const p = state.map.project([+v.lng, +v.lat]);
    const g = `${Math.floor(p.x / cell)}:${Math.floor(p.y / cell)}`;
    if (!groups.has(g)) groups.set(g, []);
    groups.get(g).push(v);
  }
  for (const vs of groups.values()) {
    if (vs.length === 1) {
      const v = vs[0];
      const mk = state.olaMaps.addMarker({ element: pinEl(v), anchor: 'bottom' }).setLngLat([+v.lng, +v.lat]).addTo(state.map);
      state.markers.push(mk); state.markerByKey.set(v.key, mk);
      continue;
    }
    const lng = vs.reduce((s, v) => s + +v.lng, 0) / vs.length, lat = vs.reduce((s, v) => s + +v.lat, 0) / vs.length;
    const el = document.createElement('button');
    el.type = 'button'; el.className = 'cluster';
    el.style.setProperty('--n', Math.min(1, vs.length / 30));
    el.innerHTML = `<span>${vs.length}</span>`;
    el.setAttribute('aria-label', `${vs.length} venues here, zoom in`);
    el.addEventListener('click', (e) => { e.stopPropagation(); fitTo(vs); });
    const mk = state.olaMaps.addMarker({ element: el }).setLngLat([lng, lat]).addTo(state.map);
    state.markers.push(mk);
    for (const v of vs) state.markerByKey.set(v.key, mk);
  }
  if (state.user) {
    if (!state.userMarker) {
      const el = document.createElement('div'); el.className = 'you'; el.setAttribute('aria-label', 'You are here');
      state.userMarker = state.olaMaps.addMarker({ element: el }).setLngLat([state.user.lng, state.user.lat]).addTo(state.map);
    } else state.userMarker.setLngLat([state.user.lng, state.user.lat]);
  }
}

function cardHtml(v, i) {
  const cat = catOf(v);
  const fav = state.favorites.has(v.key);
  const meta = [locality(v), distText(v), ratingText(v), v.open_now === true ? '<b class="open">Open now</b>' : v.open_now === false ? '<b class="closed">Closed now</b>' : '',
    v.price_level ? '₹'.repeat(Math.max(1, Math.min(4, v.price_level))) : ''].filter(Boolean);
  return `<li style="--i:${Math.min(i, 12)}"><article class="card${state.selectedKey === v.key ? ' sel' : ''}" data-key="${esc(v.key)}" tabindex="0">
    <div class="thumb" style="--c:${cat.color}" aria-hidden="true"><span>${cat.icon}</span></div>
    <div class="card-body">
      <div class="card-row"><h3>${esc(v.name)}</h3>
        <button class="fav${fav ? ' on' : ''}" type="button" data-fav aria-pressed="${fav}" aria-label="${fav ? 'Remove from' : 'Save to'} favorites">${fav ? '♥' : '♡'}</button></div>
      <div class="badges">${badges(v, 2)}</div>
      <div class="meta">${meta.map((m) => (m.startsWith('<b') ? m : esc(m))).join('<span class="dot">·</span>')}</div>
      <button class="details-btn" type="button" data-details>View details →</button>
    </div></article></li>`;
}
function renderList(list) {
  const wide = !state.map || state.map.getZoom() < MIN_DISCOVER_ZOOM;
  const names = [...state.cats].map((id) => CATEGORY[id].short || CATEGORY[id].label);
  const what = state.q ? `“${state.q}”` : names.length ? names.join(' + ') : 'Nightlife';
  $('#count').textContent = state.loading && !list.length ? `Finding ${what.toLowerCase()}…` : `${what} · ${list.length} ${list.length === 1 ? 'place' : 'places'}`;
  if (!state.panelOpen) return;
  const ul = $('#list');
  if (state.loading && !list.length) {
    ul.innerHTML = Array.from({ length: 6 }, () => '<li><div class="card skeleton"><div class="thumb"></div><div class="card-body"><i></i><i></i><i></i></div></div></li>').join('');
    $('#more').hidden = true; return;
  }
  if (!list.length) {
    const msg = state.cats.has('favorites') && state.cats.size === 1 ? 'No favorites yet. Tap ♡ on any venue to save it here.'
      : wide ? 'Zoom in or pick a city to see venues.'
        : state.cats.has('nearby') && !state.user ? 'Turn on location to see what is near you.'
          : state.lastError || 'No matching venues in this map area. Zoom out, move the map, or try another category.';
    ul.innerHTML = `<li class="empty"><span aria-hidden="true">🌙</span><p>${esc(msg)}</p>${wide ? '<button class="btn" type="button" data-open-cities>Choose a city</button>' : ''}</li>`;
    $('#more').hidden = true; return;
  }
  ul.innerHTML = list.slice(0, state.listLimit).map(cardHtml).join('');
  $('#more').hidden = list.length <= state.listLimit;
}
$('#more').onclick = () => { state.listLimit += 40; renderList(lastVisible); };

// ---------- selection: map pin <-> card <-> preview ----------
function select(key, { from = 'list' } = {}) {
  state.selectedKey = key;
  document.querySelectorAll('.card.sel').forEach((c) => c.classList.remove('sel'));
  const v = lastVisible.find((x) => x.key === key);
  renderMarkers(lastVisible);
  const pv = $('#preview');
  if (!v) { pv.hidden = true; return; }
  const card = document.querySelector(`.card[data-key="${CSS.escape(key)}"]`);
  card?.classList.add('sel');
  if (from === 'map' && card) card.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  // The list only holds venues in view, so the map only pans if the pin sits under the floating controls.
  if (from === 'list' && state.map) {
    const p = state.map.project([+v.lng, +v.lat]), box = $('#map').getBoundingClientRect();
    if (p.y < 110 || p.y > box.height - 20 || p.x < 20 || p.x > box.width - 64) state.map.easeTo({ center: [+v.lng, +v.lat], duration: 500 });
  }
  if (state.panelOpen && card) { pv.hidden = true; return; }
  const cat = catOf(v);
  pv.innerHTML = `<div class="thumb sm" style="--c:${cat.color}" aria-hidden="true"><span>${cat.icon}</span></div>
    <div class="pv-body"><b>${esc(v.name)}</b><span>${[cat.short || cat.label, distText(v), ratingText(v)].filter(Boolean).map(esc).join(' · ')}</span></div>
    <button class="btn primary sm" type="button" data-details>Details</button>`;
  pv.dataset.key = key;
  pv.hidden = false;
}
$('#preview').addEventListener('click', (e) => { if (e.target.closest('[data-details]')) openDetails($('#preview').dataset.key); });

const listEl = $('#list');
listEl.addEventListener('click', (e) => {
  if (e.target.closest('[data-open-cities]')) return openCities();
  const card = e.target.closest('.card[data-key]'); if (!card) return;
  const key = card.dataset.key;
  if (e.target.closest('[data-fav]')) return toggleFav(key, e.target.closest('[data-fav]'));
  if (e.target.closest('[data-details]') || state.selectedKey === key) return openDetails(key);
  select(key, { from: 'list' });
});
listEl.addEventListener('keydown', (e) => {
  const card = e.target.closest('.card[data-key]');
  if (card && e.key === 'Enter' && e.target === card) openDetails(card.dataset.key);
});
listEl.addEventListener('pointerover', (e) => {
  const card = e.target.closest('.card[data-key]');
  document.querySelectorAll('.pin.hl, .cluster.hl').forEach((p) => p.classList.remove('hl'));
  if (!card) return;
  const el = state.markerByKey?.get(card.dataset.key)?.getElement();
  (el?.querySelector('.pin') || el)?.classList.add('hl');
});

function toggleFav(key, btn) {
  const v = state.venues.get(key) || state.favorites.get(key) || lastVisible.find((x) => x.key === key);
  if (!v) return;
  if (state.favorites.has(key)) state.favorites.delete(key);
  else state.favorites.set(key, { id: v.id, placeId: v.placeId, name: v.name, lat: v.lat, lng: v.lng, address: v.address, type: v.type, cats: v.cats, primary: v.primary, source: v.source, g_rating: v.g_rating ?? null });
  store.set('nv_favorites', [...state.favorites.entries()]);
  if (btn) { const on = state.favorites.has(key); btn.classList.toggle('on', on); btn.textContent = on ? '♥' : '♡'; btn.setAttribute('aria-pressed', on); }
  if (state.cats.has('favorites')) render();
}

// ---------- filters & sort ----------
const sortEl = $('#sort'), withinEl = $('#within'), nameEl = $('#name-filter');
sortEl.value = state.sort; withinEl.value = String(state.filters.within || 0); nameEl.value = state.filters.text || '';
sortEl.onchange = () => { state.sort = sortEl.value; persist(); render(); };
withinEl.onchange = () => { state.filters.within = Number(withinEl.value); persist(); render(); };
let nameTimer;
nameEl.oninput = () => { clearTimeout(nameTimer); nameTimer = setTimeout(() => { state.filters.text = nameEl.value.trim(); persist(); render(); }, 200); };
for (const [id, k] of [['#f-open', 'open'], ['#f-rated', 'rated']]) {
  const b = $(id); b.setAttribute('aria-pressed', String(!!state.filters[k]));
  b.onclick = () => { state.filters[k] = !state.filters[k]; b.setAttribute('aria-pressed', String(state.filters[k])); persist(); render(); };
}

// ---------- live location (memory only; never sent except as a search centre, never stored) ----------
let watchId = null;
function onPosition(p, { recentre = false } = {}) {
  const { latitude: lat, longitude: lng } = p.coords;
  if (!isInIndia(lat, lng)) { if (recentre) status("You're outside India. Pick a city instead."); return; }
  const first = !state.user;
  state.user = { lat, lng };
  if (state.userMarker) state.userMarker.setLngLat([lng, lat]);
  if ((first && !state.view) || recentre) state.map?.flyTo({ center: [lng, lat], zoom: 14, speed: 1.6 });
  if (first || recentre) status('Live location on. Your location stays on this device.');
  render();
}
function onLocationError(err, recentre) {
  if (state.user) return;
  if (recentre) status(err?.code === 1 ? 'Location is blocked. Allow it in your browser settings, or pick a city.' : 'Could not get your location. Pick a city instead.', { error: true });
  // No location: go to the last city the person picked, otherwise stay on the India-wide view.
  if (!state.view && !recentre) { const last = CITIES.find((c) => c.name === store.get('nv_city', null)); if (last) goToCity(last); }
}
function requestLocation({ recentre = false } = {}) {
  if (!navigator.geolocation) return onLocationError(null, recentre);
  if (recentre) status('Finding your location…', { sticky: true });
  navigator.geolocation.getCurrentPosition((p) => onPosition(p, { recentre }), (e) => onLocationError(e, recentre),
    { enableHighAccuracy: true, timeout: 12000, maximumAge: 30000 });
  if (watchId === null) watchId = navigator.geolocation.watchPosition((p) => onPosition(p), () => {}, { enableHighAccuracy: true, timeout: 20000, maximumAge: 15000 });
}

// ---------- full-screen venue page ----------
const venuePage = $('#venue-page');
async function openDetails(key) {
  const v = lastVisible.find((x) => x.key === key) || state.venues.get(key) || state.favorites.get(key);
  if (!v) return;
  select(key, { from: 'none' });
  let id = v.id;
  if (String(id).startsWith('ola:')) {
    try {
      const r = await fetch('/api/venues/from-map', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ placeId: v.placeId, name: v.name, type: v.type, address: v.address, lat: v.lat, lng: v.lng }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok || !j.id) throw new Error(j.error || r.status);
      id = j.id;
      const live = state.venues.get(key); if (live) live.id = id;
      const fav = state.favorites.get(key); if (fav) { fav.id = id; store.set('nv_favorites', [...state.favorites.entries()]); }
    } catch (e) { status(`Could not open this place (${e.message}). Try again.`, { error: true }); return; }
  }
  state.detailFrom = { ...v, id, key };
  state.listScroll = $('#panel-body').scrollTop;
  history.pushState({ nvVenue: true }, '', `#/venue/${encodeURIComponent(id)}`);
  routeFromHash();
}

function closeVenuePage() {
  stopChatTimers();
  if (state.ws) { const ws = state.ws; state.ws = null; ws.close(); }
  state.activeVenueId = null; state.currentVenue = null;
}
function routeFromHash() {
  const match = location.hash.match(/^#\/venue\/(\d+)$/);
  const lounge = location.hash === '#/lounge';
  const venueId = lounge ? '0' : match ? match[1] : null;
  const routeKey = venueId ? `venue:${venueId}` : 'home';
  if (state.routeKey === routeKey) return;
  state.routeKey = routeKey;
  closeVenuePage();
  if (!venueId) {
    document.body.classList.remove('detail-open');
    venuePage.hidden = true; venuePage.innerHTML = '';
    requestAnimationFrame(() => {
      state.map?.resize(); render();
      if (state.listScroll != null) { $('#panel-body').scrollTop = state.listScroll; state.listScroll = null; }
    });
    return;
  }
  state.activeVenueId = venueId;
  document.body.classList.add('detail-open');
  venuePage.hidden = false;
  venuePage.scrollTo(0, 0);
  if (lounge) renderLounge(); else loadVenue(venueId);
}
function backToDiscovery() {
  if (history.state?.nvVenue) history.back();
  else { history.replaceState({}, '', '#/'); routeFromHash(); }
}
window.addEventListener('popstate', routeFromHash);
window.addEventListener('hashchange', routeFromHash);
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && state.activeVenueId && !gate.offsetParent) backToDiscovery(); });

async function loadVenue(id) {
  venuePage.innerHTML = `<div class="vp-loading"><div class="cover skeleton"></div><div class="vp-wrap"><i class="sk"></i><i class="sk"></i><i class="sk short"></i></div></div>`;
  try {
    const r = await fetch(`/api/venues/${encodeURIComponent(id)}`);
    if (!r.ok) throw new Error(`Could not load this place (${r.status}).`);
    const row = await r.json();
    if (state.activeVenueId !== String(id)) return;
    const from = state.detailFrom && String(state.detailFrom.id) === String(id) ? state.detailFrom : null;
    const c = classifyVenue({ name: row.name, address: row.address, dbType: row.type });
    const v = { ...row, ...(from ? { cats: from.cats, primary: from.primary, ambiguous: from.ambiguous, types: from.types, open_now: from.open_now, price_level: from.price_level, placeId: from.placeId, g_rating: row.g_rating ?? from.g_rating, g_count: row.g_count ?? from.g_count, key: from.key } : { cats: c.cats, primary: c.primary || TYPE_TO_CAT[row.type], ambiguous: c.ambiguous, key: row.osm_id?.startsWith('ola:') ? `p:${row.osm_id.slice(4)}` : `id:${row.id}` }) };
    if (row.category_fix && CATEGORY[row.category_fix]) {
      v.cats = [{ id: row.category_fix, score: 1, conf: 'manual' }, ...(v.cats || []).filter((x) => x.id !== row.category_fix && CATEGORY[x.id].dbType !== CATEGORY[row.category_fix].dbType).slice(0, 2)];
      v.primary = row.category_fix; v.ambiguous = false;
    }
    v.dist = distanceOf(v);
    state.currentVenue = v;
    renderVenue(v);
  } catch (e) {
    if (state.activeVenueId === String(id)) venuePage.innerHTML = `<div class="vp-wrap"><button class="back-btn" type="button" data-action="back">← Back</button><p>${esc(e.message)}</p></div>`;
  }
}

const STATES = ['Andhra Pradesh', 'Arunachal Pradesh', 'Assam', 'Bihar', 'Chhattisgarh', 'Goa', 'Gujarat', 'Haryana', 'Himachal Pradesh', 'Jharkhand', 'Karnataka', 'Kerala', 'Madhya Pradesh', 'Maharashtra', 'Manipur', 'Meghalaya', 'Mizoram', 'Nagaland', 'Odisha', 'Punjab', 'Rajasthan', 'Sikkim', 'Tamil Nadu', 'Telangana', 'Tripura', 'Uttar Pradesh', 'Uttarakhand', 'West Bengal', 'Delhi', 'Chandigarh', 'Puducherry', 'Jammu and Kashmir', 'Ladakh'];
function placeParts(address) {
  const a = String(address || '');
  const st = STATES.find((s) => a.toLowerCase().includes(s.toLowerCase())) || null;
  const parts = a.split(',').map((s) => s.trim()).filter((s) => s && !/^\d{6}$/.test(s) && !/^india$/i.test(s));
  const idx = st ? parts.findIndex((p) => p.toLowerCase().includes(st.toLowerCase())) : -1;
  const city = idx > 0 ? parts[idx - 1].replace(/\s*\d{6}$/, '') : parts.length > 1 ? parts[parts.length - 1] : null;
  return { state: st, city };
}
function safeUrl(value) {
  if (!value) return null;
  try { const u = new URL(/^[a-z][a-z\d+.-]*:/i.test(value) ? value : `https://${value}`); return ['http:', 'https:'].includes(u.protocol) ? u.href : null; } catch { return null; }
}

function renderVenue(v) {
  const cat = catOf(v);
  const { city, state: st } = placeParts(v.address);
  const hours = Array.isArray(v.g_hours) && v.g_hours.length ? v.g_hours.map(esc).join('<br>') : v.opening_hours ? esc(v.opening_hours) : null;
  const directions = `https://www.google.com/maps/dir/?api=1&destination=${v.lat},${v.lng}`;
  const website = safeUrl(v.website);
  const alcohol = v.serves_alcohol === 'TAKEAWAY' ? 'Take-away only' : v.serves_alcohol === 'YES' ? 'Yes' : v.serves_alcohol === 'NO' ? 'No' : null;
  const fav = state.favorites.has(v.key);
  const ratingRows = [
    v.u_rating != null ? `<div class="stat"><b>★ ${Number(v.u_rating).toFixed(1)}</b><span>${v.u_count} review${v.u_count === 1 ? '' : 's'} here</span></div>` : '',
    v.g_rating != null ? `<div class="stat"><b>★ ${Number(v.g_rating).toFixed(1)}</b><span>${v.g_count ? `${v.g_count} ratings · ` : ''}${v.google_place_id ? 'Google' : 'Ola Maps'}</span></div>` : '',
    v.dist != null ? `<div class="stat"><b>${esc(distText(v))}</b><span>from ${state.user ? 'you' : 'map centre'}</span></div>` : '',
    v.visited ? `<div class="stat"><b>${v.visited}</b><span>traveller check-ins</span></div>` : '',
  ].filter(Boolean).join('');
  const facts = [
    ['Address', v.address ? esc(v.address) : null],
    ['City', city ? esc(city) : null], ['State', st ? esc(st) : null],
    ['Open now', v.open_now === true ? '<b class="open">Open now</b> <small>(Ola Maps)</small>' : v.open_now === false ? '<b class="closed">Closed now</b> <small>(Ola Maps)</small>' : null],
    ['Hours', hours],
    ['Phone', v.phone ? `<a href="tel:${encodeURIComponent(v.phone)}">${esc(v.phone)}</a>` : null],
    ['Website', website ? `<a href="${esc(website)}" target="_blank" rel="noopener">${esc(v.website)}</a>` : null],
    ['Price', v.price_level ? `${'₹'.repeat(Math.max(1, Math.min(4, v.price_level)))} <small>(Ola Maps)</small>` : null],
    ['Alcohol', alcohol],
    ['Outlet type', v.primary === 'bevco' ? (isPremiumBevco(v.name) ? 'Premium / self-service BEVCO outlet (from its name)' : 'BEVCO retail outlet') : null],
  ].filter(([, x]) => x);
  const missing = [!hours && v.open_now == null ? 'opening hours' : null, !v.phone ? 'phone' : null].filter(Boolean);
  const nearby = [...state.venues.values()].filter((x) => keyOf(x) !== v.key && Number.isFinite(+x.lat) && km(v, x) < 3 && x.cats?.length)
    .map((x) => ({ ...x, key: keyOf(x), d: km(v, x) })).sort((a, b) => a.d - b.d).slice(0, 8);
  const source = v.osm_id?.startsWith('ola:') ? 'Ola Maps' : v.source === 'user' ? 'a traveller (not yet checked)' : v.source === 'osm' ? 'OpenStreetMap contributors' : (v.source || 'Ola Maps');

  venuePage.innerHTML = `
    <div class="cover" style="--c:${cat.color}">
      <div class="cover-art" aria-hidden="true"><span>${cat.icon}</span></div>
      <div class="cover-bar">
        <button class="glass-btn" type="button" data-action="back" aria-label="Back to the map">← Back</button>
        <span class="cover-actions">
          <button class="glass-btn" type="button" data-action="fav" aria-pressed="${fav}">${fav ? '♥ Saved' : '♡ Save'}</button>
          <button class="glass-btn" type="button" data-action="share">↗ Share</button>
        </span>
      </div>
      <p class="cover-note">No photos yet</p>
    </div>
    <div class="vp-wrap">
      <div class="vp-head">
        <div class="badges">${badges(v, 4)}</div>
        <h1>${esc(v.name)}</h1>
        ${v.name_ml ? `<p class="ml">${esc(v.name_ml)}</p>` : ''}
        <p class="sub">${esc([...new Set([city, st].filter(Boolean))].join(', ') || locality(v))}</p>
        ${v.ambiguous ? '<p class="flag">The category comes from the Ola Maps search and is not confirmed. Spot a mistake? Use "Wrong category?" below.</p>' : ''}
      </div>
      ${ratingRows ? `<div class="stats">${ratingRows}</div>` : ''}
      <div class="cta">
        <a class="btn primary" href="${esc(directions)}" target="_blank" rel="noopener">➜ Directions</a>
        <button class="btn" type="button" data-action="chat">💬 Chat</button>
        ${v.phone ? `<a class="btn" href="tel:${encodeURIComponent(v.phone)}">☎ Call</a>` : ''}
      </div>
      <section class="vp-card"><h2>Details</h2>
        ${facts.map(([k, x]) => `<div class="kv"><span>${k}</span><div>${x}</div></div>`).join('')}
        ${missing.length ? `<p class="fine">Not listed: ${missing.join(', ')}. Call ahead or check locally.</p>` : ''}
        ${(v.amenities || []).length ? `<h3>Facilities</h3><div class="badges">${v.amenities.map((a) => `<span class="badge muted">${esc(a)}</span>`).join('')}</div>` : ''}
        <p class="fine">Source: ${esc(source)}.</p>
        <details class="fix"><summary>Wrong category?</summary>
          <form id="fixform" class="fix-row">
            <select id="fix-cat" aria-label="Right category">${REAL_CATEGORIES.map((c) => `<option value="${c.id}"${c.id === v.primary ? ' selected' : ''}>${c.icon} ${esc(c.label)}</option>`).join('')}</select>
            <button class="btn sm" type="submit">Suggest</button>
          </form>
          <p class="fine" id="fix-status" role="status" aria-live="polite">When ${3} travellers agree, the label changes for everyone.</p>
        </details>
      </section>
      ${LINGO[v.primary] ? `<section class="vp-card lingo"><h2>About ${esc(cat.label.toLowerCase())}</h2><p>${esc(LINGO[v.primary])}</p><p class="fine">General information, not specific to this place. We don't list menus, stock or prices we can't verify.</p></section>` : ''}
      <div class="dry"><b>Dry days and timings vary by state.</b> Check before you go. Legal age only. Never drink and drive.</div>
      ${nearby.length ? `<section class="vp-near"><h2>Nearby</h2><div class="near-row">${nearby.map((x) => { const c = catOf(x); return `<button class="near" type="button" data-near="${esc(x.key)}"><span class="thumb sm" style="--c:${c.color}">${c.icon}</span><b>${esc(x.name)}</b><small>${esc(c.short || c.label)} · ${x.d < 1 ? `${Math.round(x.d * 1000)} m` : `${x.d.toFixed(1)} km`}</small></button>`; }).join('')}</div></section>` : ''}
      <section class="vp-card chat" id="chat">
        <h2>The Table <span class="muted" id="online">${v.online || 0} here now</span></h2>
        <p class="fine">House rules: be nice. No phone numbers, live locations or sales pitches.</p>
        <div id="chat-status" class="action-status" role="status" aria-live="polite"></div>
        <div class="msgs" id="msgs" aria-live="polite"></div><div id="warn"></div>
        <div class="compose"><input id="msgin" maxlength="500" placeholder="Say something nice (or useful)" aria-label="Message"><button id="send" class="btn primary" type="button">Send</button></div>
        <button id="stamp" class="btn wide" type="button">📍 I'm here, stamp me</button>
      </section>
      <section class="vp-card"><h2>What travellers say</h2>
        <div id="revs"></div>
        <div id="review-status" class="action-status" role="status" aria-live="polite"></div>
        <form class="review" id="revform">
          <select id="stars" aria-label="Stars"><option value="5">★★★★★</option><option value="4">★★★★</option><option value="3">★★★</option><option value="2">★★</option><option value="1">★</option></select>
          <textarea id="revtext" maxlength="800" placeholder="Tell fellow travellers what to expect"></textarea>
          <button type="submit" class="btn primary">Add my review</button>
        </form>
      </section>
      <p class="fine center">Not affiliated with BEVCO or any venue. Information only: we don't sell or deliver alcohol.</p>
    </div>`;
  loadReviews(v.id);
  startChat(v);
}

async function renderLounge() {
  state.currentVenue = null;
  venuePage.innerHTML = `<div class="vp-wrap lounge-wrap"><button class="back-btn" type="button" data-action="back">← Back</button>
    <section class="vp-card chat" id="chat">
      <h1>The Lounge <span class="muted" id="online">… here now</span></h1>
      <p class="fine">One big table for everyone: plans, tips, "is it a dry day?" questions. Each place also has its own chat.</p>
      <p class="fine">House rules: be nice. No phone numbers, live locations or sales pitches.</p>
      <div id="chat-status" class="action-status" role="status" aria-live="polite"></div>
      <div class="msgs tall" id="msgs" aria-live="polite"></div><div id="warn"></div>
      <div class="compose"><input id="msgin" maxlength="500" placeholder="Say hi to everyone" aria-label="Message"><button id="send" class="btn primary" type="button">Send</button></div>
    </section></div>`;
  fetch('/api/lounge').then((r) => r.json()).then((j) => { if (state.activeVenueId === '0' && $('#online')) $('#online').textContent = `${j.online || 0} here now`; }).catch(() => {});
  startChat({ id: 0 });
}

venuePage.addEventListener('click', async (e) => {
  const action = e.target.closest('[data-action]')?.dataset.action;
  const v = state.currentVenue;
  if (action === 'back') return backToDiscovery();
  if (action === 'chat') return $('#chat')?.scrollIntoView({ behavior: 'smooth' });
  if (action === 'fav' && v) {
    const b = e.target.closest('[data-action]');
    if (!state.venues.has(v.key) && !state.favorites.has(v.key)) state.venues.set(v.key, v);
    toggleFav(v.key, null);
    const on = state.favorites.has(v.key); b.textContent = on ? '♥ Saved' : '♡ Save'; b.setAttribute('aria-pressed', on);
    return;
  }
  if (action === 'share' && v) {
    const url = location.href;
    try {
      if (navigator.share) await navigator.share({ title: v.name, text: `${v.name} on Night Out India`, url });
      else { await navigator.clipboard.writeText(url); e.target.textContent = '✓ Link copied'; }
    } catch {}
    return;
  }
  const near = e.target.closest('[data-near]');
  if (near) {
    const x = state.venues.get(near.dataset.near);
    if (!x) return;
    lastVisible = [...lastVisible.filter((y) => y.key !== near.dataset.near), { ...x, key: near.dataset.near, dist: distanceOf(x) }];
    history.back();
    setTimeout(() => openDetails(near.dataset.near), 60);
    return;
  }
  if (e.target.closest('#stamp') && v) checkIn(v.id);
});
venuePage.addEventListener('submit', async (e) => {
  if (e.target.id === 'fixform' && state.currentVenue) {
    e.preventDefault();
    if (!state.token) return requireSignIn('Confirm your age and privacy consent to suggest a category.');
    const r = await fetch(`/api/venues/${encodeURIComponent(state.currentVenue.id)}/category-report`, { method: 'POST', headers: auth(), body: JSON.stringify({ suggested: $('#fix-cat').value }) });
    const j = await r.json().catch(() => ({}));
    if (r.status === 401) return requireSignIn('Your session expired. Confirm again to suggest a category.');
    $('#fix-status').textContent = r.ok ? (j.corrected ? 'Thanks. Enough travellers agreed, so the label is now corrected.' : 'Thanks. Your suggestion is saved.') : 'Could not save that. Try again.';
    return;
  }
  if (e.target.id !== 'revform' || !state.currentVenue) return;
  e.preventDefault(); postReview(state.currentVenue.id);
});

// ---------- reviews, check-in, chat (same API and behaviour as before) ----------
const auth = () => ({ 'Content-Type': 'application/json', Authorization: 'Bearer ' + (state.token || '') });
function warn(msg) { const w = $('#warn'); if (w) w.innerHTML = msg ? `<div class="warn">${esc(msg)}</div>` : ''; }
function setActionStatus(sel, message, isError = false) { const el = $(sel); if (!el) return; el.textContent = message; el.classList.toggle('error', isError); }

async function loadReviews(id) {
  try {
    const r = await fetch(`/api/venues/${encodeURIComponent(id)}/reviews`);
    if (!r.ok) throw new Error('Could not load reviews. Try again.');
    const j = await r.json();
    if (state.activeVenueId !== String(id)) return;
    $('#revs').innerHTML = j.reviews.length
      ? j.reviews.map((x) => `<div class="rev"><b>${esc(x.name)}</b> <span class="stars">${'★'.repeat(x.stars)}</span><div>${esc(x.body || '')}</div></div>`).join('')
      : '<p class="muted">No reviews yet. Be the first.</p>';
  } catch (e) { if (state.activeVenueId === String(id)) setActionStatus('#review-status', e.message, true); }
}
async function postReview(id) {
  if (!state.token) return requireSignIn('Confirm your age and privacy consent to post a review.');
  const button = $('#revform button[type="submit"]');
  button.disabled = true; button.textContent = 'Posting…'; setActionStatus('#review-status', '');
  try {
    const r = await fetch(`/api/venues/${encodeURIComponent(id)}/reviews`, { method: 'POST', headers: auth(), body: JSON.stringify({ stars: $('#stars').value, body: $('#revtext').value }) });
    const result = await r.json().catch(() => ({}));
    if (r.status === 401) return requireSignIn('Your session expired. Confirm your age and privacy consent again to continue.');
    if (!r.ok) {
      const messages = { BAD_STARS: 'Choose 1 to 5 stars.', BLOCKED_CONTENT: 'That review contains content that is not allowed.', PHONE_NUMBER: 'Phone numbers cannot be included in reviews.', LOCATION_SHARING: 'Live locations cannot be included in reviews.', PROMOTION: 'Promotional reviews are not allowed.' };
      throw new Error(messages[result.error] || 'Could not post your review. Please try again.');
    }
    $('#revtext').value = ''; setActionStatus('#review-status', 'Your review was posted.');
    await loadReviews(id);
  } catch (e) { setActionStatus('#review-status', e.message, true); } finally { button.disabled = false; button.textContent = 'Add my review'; }
}
function checkIn(id) {
  if (!state.token) return warn('Sign in first by ticking the age and privacy boxes.');
  if (!navigator.geolocation) return warn('Your browser cannot share location.');
  navigator.geolocation.getCurrentPosition(async (p) => {
    const r = await fetch(`/api/venues/${id}/check-in`, { method: 'POST', headers: auth(), body: JSON.stringify({ lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy }) });
    const j = await r.json();
    warn(r.ok ? 'Stamped! Verified on our server. Your exact spot stays private.'
      : ({ TOO_FAR: 'You need to be within about 200 m of the place.', POOR_ACCURACY: 'Your GPS is too fuzzy. Step outside and try again.', COOLDOWN: 'Already stamped recently. Come back later.' }[j.error] || 'Check-in failed.'));
  }, () => warn('We need your location for one second to verify the check-in. It is never stored.'), { enableHighAccuracy: true, timeout: 10000 });
}
function addMsg(m) {
  const box = $('#msgs'); if (!box) return;
  const d = document.createElement('div');
  d.className = 'msg' + (m.name === state.name ? ' me' : ''); d.dataset.id = m.id;
  const who = document.createElement('div'); who.className = 'who'; who.textContent = m.name;
  if (m.visited) { const b = document.createElement('span'); b.className = 'badge-mini'; b.textContent = 'Been here'; who.appendChild(b); }
  if (m.name !== state.name) {
    const rp = document.createElement('button'); rp.className = 'rep'; rp.type = 'button'; rp.textContent = 'report';
    rp.onclick = async () => { await fetch(`/api/messages/${m.id}/report`, { method: 'POST', headers: auth() }); rp.textContent = 'reported'; rp.disabled = true; };
    who.appendChild(rp);
  }
  const b = document.createElement('div'); b.className = 'b'; b.textContent = m.body;
  d.append(who, b); box.appendChild(d); box.scrollTop = box.scrollHeight;
}
const CHAT_ERRORS = {
  BLOCKED_CONTENT: 'That message is not allowed.', PHONE_NUMBER: 'Phone numbers stay out of the chat.',
  LOCATION_SHARING: 'Live locations stay out of the chat.', PROMOTION: 'No sales pitches here.',
  RATE_LIMIT: 'Slow down a little.', MUTED: 'You are muted for a while after reports.', SIGN_IN: 'Please sign in first.', BAD_LENGTH: 'Keep it under 500 characters.',
};
let chatTimers = { ping: null, retry: null };
function stopChatTimers() { clearInterval(chatTimers.ping); clearTimeout(chatTimers.retry); chatTimers = { ping: null, retry: null }; }
async function startChat(v) {
  const room = String(v.id);
  const lounge = room === '0';
  const stillHere = () => state.activeVenueId === room;
  const send = () => {
    const input = $('#msgin'); const body = input.value.trim(); if (!body) return;
    if (!state.token) return requireSignIn('Confirm your age and privacy consent to join the chat.');
    if (!state.ws || state.ws.readyState !== WebSocket.OPEN) return setActionStatus('#chat-status', 'Chat is reconnecting. Your message was not sent.', true);
    warn(''); state.ws.send(JSON.stringify({ t: 'msg', body })); input.value = '';
  };
  $('#send').onclick = send;
  $('#msgin').onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); send(); } };
  const seen = new Set();
  const showMsg = (m) => { if (seen.has(m.id)) return; seen.add(m.id); addMsg(m); };
  const loadHistory = async () => {
    try {
      const r = await fetch(lounge ? '/api/lounge/messages' : `/api/venues/${encodeURIComponent(v.id)}/messages`);
      if (!r.ok) throw new Error(`Could not load chat history (${r.status}).`);
      const j = await r.json(); if (stillHere()) j.messages.forEach(showMsg);
    } catch (e) { if (stillHere()) setActionStatus('#chat-status', e.message, true); }
  };
  await loadHistory();
  if (!stillHere()) return;
  if (!state.token) return setActionStatus('#chat-status', 'Confirm your age and privacy consent to join the chat.');
  try {
    const s = await fetch('/api/session', { headers: auth() });
    if (!stillHere()) return;
    if (s.status === 401) return requireSignIn('Your session expired. Confirm your age and privacy consent again to continue.');
    if (!s.ok) throw new Error('Could not verify your session.');
  } catch (e) { if (stillHere()) setActionStatus('#chat-status', e.message, true); return; }
  let attempt = 0;
  const connect = () => {
    if (!stillHere() || !state.token) return;
    stopChatTimers();
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    const ws = new WebSocket(`${proto}://${location.host}/api/ws?${lounge ? 'room=lounge' : `venue=${encodeURIComponent(v.id)}`}&token=${encodeURIComponent(state.token)}`);
    state.ws = ws;
    setActionStatus('#chat-status', attempt ? 'Reconnecting…' : 'Connecting to the chat…');
    ws.onopen = () => {
      if (!stillHere() || state.ws !== ws) return;
      const re = attempt > 0; attempt = 0;
      setActionStatus('#chat-status', 'Connected. Say hello!');
      chatTimers.ping = setInterval(() => { if (ws.readyState === WebSocket.OPEN) ws.send('ping'); }, 30000);
      if (re) loadHistory();
    };
    ws.onmessage = (e) => {
      if (!stillHere() || e.data === 'pong') return;
      let m; try { m = JSON.parse(e.data); } catch { return; }
      if (m.t === 'msg') { showMsg(m); setActionStatus('#chat-status', ''); }
      else if (m.t === 'presence' && $('#online')) $('#online').textContent = `${m.online} here now`;
      else if (m.t === 'removed') document.querySelector(`.msg[data-id="${m.id}"]`)?.remove();
      else if (m.t === 'error') setActionStatus('#chat-status', CHAT_ERRORS[m.code] || 'Message not sent.', true);
    };
    ws.onclose = (e) => {
      if (!stillHere() || state.ws !== ws) return;
      state.ws = null; stopChatTimers();
      if (e.code === 1008 || e.code === 4001) return requireSignIn('Confirm your age and privacy consent again to continue.');
      const wait = Math.min(30000, 1000 * 2 ** attempt++);
      setActionStatus('#chat-status', `Chat disconnected. Reconnecting in ${Math.round(wait / 1000)} s…`, true);
      chatTimers.retry = setTimeout(connect, wait);
    };
    ws.onerror = () => {};
  };
  connect();
}

// ---------- add a place (community suggestions) ----------
$('#s-type').innerHTML = REAL_CATEGORIES.map((c) => `<option value="${c.dbType}">${c.icon} ${esc(c.label)}</option>`).join('');
const SUGGEST_ERRORS = {
  SIGN_IN: 'Tick the age and privacy boxes first.', DUPLICATE: 'That place is already listed here.',
  TOO_MANY: 'You have added enough places today. Try again tomorrow.', OUTSIDE_KERALA: 'Move the map inside India first.',
  BAD_NAME: 'Give the place a name of 2 to 80 characters.', BAD_TYPE: 'Pick a type.',
};
$('#add-place').onclick = () => {
  if (!state.token) return requireSignIn('Confirm your age and privacy consent to add a place.');
  if (!state.map) return status('Adding a place needs the map, which is not available right now.', { error: true });
  const c = state.map.getCenter();
  $('#suggest-form').reset();
  $('#suggest-msg').textContent = `The place is added at the centre of the map (${c.lat.toFixed(4)}, ${c.lng.toFixed(4)}). Move the map there first.`;
  $('#suggest-dialog').showModal(); $('#s-name').focus();
};
$('#suggest-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const c = state.map.getCenter();
  const r = await fetch('/api/venues', { method: 'POST', headers: auth(), body: JSON.stringify({ name: $('#s-name').value, type: $('#s-type').value, address: $('#s-address').value, lat: c.lat, lng: c.lng }) });
  if (r.ok) {
    $('#suggest-dialog').close(); status('Thanks. Your place is listed and marked as not yet checked.');
    state.coverage = []; discover(); return;
  }
  const code = (await r.json().catch(() => ({}))).error;
  if (code === 'SIGN_IN') { $('#suggest-dialog').close(); return requireSignIn('Your session expired. Confirm again to add a place.'); }
  $('#suggest-msg').textContent = SUGGEST_ERRORS[code] || 'Could not add that place. Check the name and try again.';
});
$('#suggest-cancel').onclick = () => $('#suggest-dialog').close();

// ---------- start ----------
if (!location.hash) history.replaceState({}, '', '#/');
renderChips();
setPanel(state.panelOpen);
initMap().catch((e) => { console.error('Map failed', e); status('The map could not load. Check your connection and reload.', { error: true, sticky: true }); });
// Ask for location only if the person already allowed it, or on first visit with nothing chosen yet.
(async () => {
  let perm = 'prompt';
  try { perm = (await navigator.permissions?.query({ name: 'geolocation' }))?.state || 'prompt'; } catch {}
  if (perm === 'granted' || (perm === 'prompt' && !state.view)) requestLocation();
  else onLocationError({ code: 1 }, false);
})();
routeFromHash();
// Count which shared link brought this visit (?ref=whatsapp etc.), once per browser session. No personal data.
try {
  const ref = new URLSearchParams(location.search).get('ref');
  if (ref && !sessionStorage.getItem('nv_ref_sent')) {
    sessionStorage.setItem('nv_ref_sent', '1');
    fetch('/api/visit', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ref }) }).catch(() => {});
  }
} catch {}
