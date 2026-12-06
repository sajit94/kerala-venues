(() => {
'use strict';
const TYPES = {
  BEVCO: { label: 'BEVCO run', group: 'retail' }, PREMIUM_BEVCO: { label: 'Premium BEVCO', group: 'retail' },
  PRIVATE_SHOP: { label: 'Wine & beer shop', group: 'retail' }, BAR: { label: 'Bar', group: 'bars' }, PUB: { label: 'Pub', group: 'bars' },
  TODDY_SHOP: { label: 'Kallu shaap', group: 'toddy' }, CAFE: { label: 'Chill spot', group: 'cafes' },
  RESTAURANT: { label: 'Restaurant', group: 'cafes' }, HOTEL: { label: 'Hotel bar', group: 'bars' }, RESORT: { label: 'Resort bar', group: 'bars' }
};
const GROUPS = { retail: ['#16B5A5', 'R'], bars: ['#FF5A4E', 'B'], toddy: ['#B6E04A', 'T'], cafes: ['#FFB627', 'C'] };
const FILTERS = [['all', 'Everything'], ['retail', 'BEVCO runs'], ['bars', 'Bars & pubs'], ['toddy', 'Kallu shaap'], ['cafes', 'Chill spots']];
const LINGO = {
  TODDY_SHOP: 'A kallu shaap is a licensed local shop serving fresh palm toddy, usually with fiery Kerala food like fish curry and tapioca.',
  BEVCO: 'BEVCO is the state-run chain that sells bottled liquor to take away. You cannot drink inside the outlet.',
  PREMIUM_BEVCO: 'A premium BEVCO outlet: self-service aisles and a wider range of premium brands, for take-away only.',
  PRIVATE_SHOP: 'A private wine and beer shop, for take-away only.',
  BAR: 'A licensed bar. Many serve food alongside beer, wine and spirits.', PUB: 'An evening pub with music and a social crowd.',
  CAFE: 'A relaxed cafe for coffee and snacks. Usually no alcohol, a great meeting point.', RESTAURANT: 'A restaurant that serves alcohol with meals.'
};
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const state = {
  filter: 'all', q: '', venues: [], markers: new Map(), map: null,
  token: localStorage.getItem('kv_token'), name: localStorage.getItem('kv_name'), cur: null, ws: null
};

// ---------- age gate ----------
const gate = $('#gate'), age = $('#age'), consent = $('#consent'), go = $('#go');
function syncGate() { const ok = age.checked && consent.checked; go.disabled = !ok; go.textContent = ok ? "Let's go" : 'Tick both to go'; }
age.onchange = consent.onchange = syncGate;
go.onclick = async () => {
  try {
    const r = await fetch('/api/guest', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ageConfirmed: true, consent: true }) });
    const j = await r.json();
    if (j.token) { state.token = j.token; state.name = j.name; localStorage.setItem('kv_token', j.token); localStorage.setItem('kv_name', j.name); }
  } catch (e) { /* browse-only if the API is unreachable */ }
  gate.classList.add('hide');
};
if (state.token) gate.classList.add('hide');

// ---------- Google Maps ----------
function loadGoogleMaps(key) {
  return new Promise((resolve, reject) => {
    if (window.google?.maps) return resolve();
    const s = document.createElement('script');
    s.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(key)}&v=weekly`;
    s.async = true;
    s.onload = resolve;
    s.onerror = () => reject(new Error('Google Maps failed to load'));
    document.head.appendChild(s);
  });
}

function markerIcon(v) {
  const g = GROUPS[(TYPES[v.type] || { group: 'cafes' }).group];
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="34" height="34" viewBox="0 0 34 34">` +
    `<circle cx="17" cy="17" r="15" fill="${g[0]}" stroke="#fff" stroke-width="2"/>` +
    `<text x="17" y="22" font-family="sans-serif" font-size="14" font-weight="700" text-anchor="middle" fill="#111">${g[1]}</text></svg>`;
  return {
    url: 'data:image/svg+xml;charset=UTF-8,' + encodeURIComponent(svg),
    scaledSize: new google.maps.Size(34, 34),
    anchor: new google.maps.Point(17, 17)
  };
}

function initMap() {
  state.map = new google.maps.Map($('#map'), {
    center: { lat: 10.1, lng: 76.4 }, zoom: 8,
    mapTypeControl: false, streetViewControl: false, fullscreenControl: true
  });
}

function buildMarkers() {
  state.markers.forEach((m) => m.setMap(null));
  state.markers.clear();
  if (!state.map) return;
  state.venues.forEach((v) => {
    const m = new google.maps.Marker({ position: { lat: v.lat, lng: v.lng }, map: state.map, title: v.name, icon: markerIcon(v) });
    m.addListener('click', () => openVenue(v.id));
    state.markers.set(v.id, m);
  });
}

function visible() {
  const q = state.q.trim().toLowerCase();
  return state.venues.filter((v) => (state.filter === 'all' || (TYPES[v.type] || {}).group === state.filter) &&
    (!q || `${v.name} ${v.address || ''} ${v.name_ml || ''} ${(TYPES[v.type] || {}).label || ''}`.toLowerCase().includes(q)));
}
function ratingOf(v) { const r = v.u_rating ?? v.g_rating; return r ? Number(r).toFixed(1) : null; }

function render() {
  const vs = visible();
  const shown = new Set(vs.map((v) => v.id));
  state.markers.forEach((m, id) => m.setVisible(shown.has(id)));
  $('#count').textContent = vs.length ? `${vs.length} places${vs.length >= 1500 ? ' (zoom in for more)' : ''}` : 'Nothing here. Even the coconuts are confused.';
  $('#list').innerHTML = vs.slice(0, 150).map((v) => {
    const t = TYPES[v.type] || { label: v.type, group: 'cafes' }, r = ratingOf(v);
    return `<li><button class="card pop" data-id="${v.id}"><div class="row"><span class="tag" style="background:${GROUPS[t.group][0]}">${esc(t.label)}</span>${r ? `<span class="tag rate">${r}</span>` : ''}</div>
      <h3>${esc(v.name)}</h3><div class="muted">${esc(v.address || 'Kerala')}</div></button></li>`;
  }).join('');
}

$('#list').addEventListener('click', (e) => {
  const b = e.target.closest('[data-id]');
  if (!b) return;
  const v = state.venues.find((x) => x.id == b.dataset.id);
  if (v && state.map) { state.map.panTo({ lat: v.lat, lng: v.lng }); state.map.setZoom(15); }
  openVenue(b.dataset.id);
});

async function load() {
  try {
    const r = await fetch('/api/venues?limit=3000');
    state.venues = (await r.json()).venues;
  } catch (e) { $('#count').textContent = 'Could not load venues. Try again in a moment.'; return; }
  buildMarkers();
  render();
  if (state.map && state.venues.length) {
    const b = new google.maps.LatLngBounds();
    state.venues.forEach((v) => b.extend({ lat: v.lat, lng: v.lng }));
    state.map.fitBounds(b, 40);
  }
}

async function boot() {
  let cfg = {};
  try { cfg = await (await fetch('/api/config')).json(); } catch (e) { /* no config, list still works */ }
  if (!cfg.mapsKey) {
    $('#map').innerHTML = '<p class="fine" style="padding:2em">Map is off: set GOOGLE_MAPS_BROWSER_KEY in wrangler.jsonc and redeploy.</p>';
  } else {
    try { await loadGoogleMaps(cfg.mapsKey); initMap(); }
    catch (e) { $('#map').innerHTML = '<p class="fine" style="padding:2em">The map could not load. The venue list still works.</p>'; }
  }
  load();
}

// ---------- filters ----------
const chips = $('#chips');
chips.innerHTML = FILTERS.map(([id, l]) => `<button class="chip pop" data-f="${id}" aria-pressed="${id === 'all'}">${l}</button>`).join('');
chips.onclick = (e) => {
  const b = e.target.closest('[data-f]'); if (!b) return;
  state.filter = b.dataset.f;
  chips.querySelectorAll('.chip').forEach((c) => c.setAttribute('aria-pressed', c === b));
  render();
};
let qt; $('#q').oninput = (e) => { clearTimeout(qt); qt = setTimeout(() => { state.q = e.target.value; render(); }, 150); };
$('#toggle').onclick = () => {
  const l = document.querySelector('.layout'); l.classList.toggle('showlist');
  $('#toggle').textContent = l.classList.contains('showlist') ? 'Show map' : 'Show list';
};

// ---------- venue drawer ----------
const drawer = $('#drawer'), detail = $('#detail');
$('#close').onclick = closeVenue;
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && drawer.classList.contains('open')) closeVenue(); });
function closeVenue() {
  drawer.classList.remove('open'); drawer.setAttribute('aria-hidden', 'true');
  if (state.ws) { state.ws.close(); state.ws = null; }
  state.cur = null;
}

async function openVenue(id) {
  const r = await fetch('/api/venues/' + id); if (!r.ok) return;
  const v = await r.json(); state.cur = v;
  const t = TYPES[v.type] || { label: v.type, group: 'cafes' };
  const hours = v.g_hours ? v.g_hours.map(esc).join('<br>') : esc(v.opening_hours || 'Unknown. Call ahead.');
  const rating = v.u_rating ?? v.g_rating;
  const dir = `https://www.google.com/maps/dir/?api=1&destination=${v.lat},${v.lng}${v.google_place_id ? '&destination_place_id=' + encodeURIComponent(v.google_place_id) : ''}`;
  detail.innerHTML = `
    <span class="tag" style="background:${GROUPS[t.group][0]}">${esc(t.label)}</span>
    <h2>${esc(v.name)}</h2>${v.name_ml ? `<div>${esc(v.name_ml)}</div>` : ''}
    <div class="row" style="margin-top:8px">${rating ? `<span class="tag rate">${Number(rating).toFixed(1)} / 5</span>` : '<span class="tag">No ratings yet</span>'}
      <span class="muted">${v.u_count || 0} traveller reviews${v.g_count ? ` · ${v.g_count} on Google` : ''}</span></div>
    ${LINGO[v.type] ? `<div class="box lingo"><b>Local lingo, decoded</b><br>${esc(LINGO[v.type])}</div>` : ''}
    <div class="btnrow"><a class="btn teal pop" href="${dir}" target="_blank" rel="noopener">Take me</a>
      <a class="btn lime pop" href="#chat" id="tochat">Join the chat</a></div>
    <div class="box">
      <div class="kv"><span>Hours</span><b>${hours}</b></div>
      <div class="kv"><span>Address</span><b>${esc(v.address || 'Not listed')}</b></div>
      ${v.phone ? `<div class="kv"><span>Phone</span><b>${esc(v.phone)}</b></div>` : ''}
      <div class="kv"><span>Alcohol</span><b>${v.serves_alcohol === 'TAKEAWAY' ? 'Take-away only' : v.serves_alcohol === 'YES' ? 'Yes' : v.serves_alcohol === 'NO' ? 'No' : 'Unknown'}</b></div>
      <div class="kv"><span>Been here</span><b>${v.visited} travellers</b></div>
      ${v.amenities.length ? `<div style="margin-top:6px">${v.amenities.map((a) => `<span class="tag">${esc(a)}</span>`).join(' ')}</div>` : ''}
      ${v.g_rating ? '<div class="muted" style="margin-top:8px">Google rating and hours shown with attribution to Google.</div>' : ''}
    </div>
    <div class="dry"><b>Dry day alert.</b> Kerala sometimes goes bone dry and hours change. Check before you trek.</div>
    <div class="chat" id="chat"><h3>The Table <span class="muted" id="online">${v.online || 0} here now</span></h3>
      <div class="rules"><b>House rules:</b> be nice. No phone numbers, live locations or sales pitches.</div>
      <div class="msgs" id="msgs" aria-live="polite"></div><div id="warn"></div>
      <div class="compose"><input id="msgin" maxlength="500" placeholder="Say something nice (or useful)" aria-label="Message"><button id="send" class="pop" type="button">Send</button></div>
      <div class="compose" style="border-top:0;padding-top:0"><button id="stamp" class="pop" type="button" style="background:var(--lime);flex:1">I'm here. Stamp me!</button></div></div>
    <div class="box"><h3 style="margin:0 0 8px;font:800 20px var(--display)">What travellers say</h3>
      <div id="revs"></div>
      <form class="review" id="revform"><select id="stars" aria-label="Stars"><option value="5">5 stars</option><option value="4">4 stars</option><option value="3">3 stars</option><option value="2">2 stars</option><option value="1">1 star</option></select>
        <textarea id="revtext" maxlength="800" placeholder="Tell fellow travellers what to expect"></textarea><button type="submit" class="pop">Add my review</button></form></div>`;
  drawer.classList.add('open'); drawer.setAttribute('aria-hidden', 'false'); drawer.scrollTop = 0;
  $('#tochat').onclick = (e) => { e.preventDefault(); $('#chat').scrollIntoView({ behavior: 'smooth' }); };
  loadReviews(v.id); startChat(v);
  $('#revform').onsubmit = (e) => { e.preventDefault(); postReview(v.id); };
  $('#stamp').onclick = () => checkIn(v.id);
}

async function loadReviews(id) {
  const j = await (await fetch(`/api/venues/${id}/reviews`)).json();
  $('#revs').innerHTML = j.reviews.length
    ? j.reviews.map((r) => `<div class="rev"><b>${esc(r.name)}</b> · ${r.stars}/5<div>${esc(r.body || '')}</div></div>`).join('')
    : '<div class="muted">Be the first to review this place.</div>';
}
const auth = () => ({ 'Content-Type': 'application/json', Authorization: 'Bearer ' + (state.token || '') });
function warn(msg) { const w = $('#warn'); if (w) w.innerHTML = msg ? `<div class="warn">${esc(msg)}</div>` : ''; }

async function postReview(id) {
  if (!state.token) return warn('Tick the age and privacy boxes first (refresh to see them).');
  const r = await fetch(`/api/venues/${id}/reviews`, { method: 'POST', headers: auth(), body: JSON.stringify({ stars: $('#stars').value, body: $('#revtext').value }) });
  if (r.ok) { $('#revtext').value = ''; loadReviews(id); } else warn('Could not post that review. Check the text and try again.');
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

// ---------- chat ----------
function addMsg(m) {
  const box = $('#msgs'); if (!box) return;
  const d = document.createElement('div');
  d.className = 'msg' + (m.name === state.name ? ' me' : ''); d.dataset.id = m.id;
  const who = document.createElement('div'); who.className = 'who'; who.textContent = m.name;
  if (m.visited) { const b = document.createElement('span'); b.className = 'badge'; b.textContent = 'Been here'; who.appendChild(b); }
  if (m.name !== state.name) {
    const rp = document.createElement('button'); rp.className = 'rep'; rp.type = 'button'; rp.textContent = 'report';
    rp.onclick = async () => { await fetch(`/api/messages/${m.id}/report`, { method: 'POST', headers: auth() }); rp.textContent = 'reported'; rp.disabled = true; };
    who.appendChild(rp);
  }
  const b = document.createElement('div'); b.className = 'b'; b.textContent = m.body;
  d.append(who, b); box.appendChild(d); box.scrollTop = box.scrollHeight;
}

async function startChat(v) {
  const j = await (await fetch(`/api/venues/${v.id}/messages`)).json();
  j.messages.forEach(addMsg);
  if (!state.token) { warn('Chat needs the age and privacy boxes ticked. Refresh to see them.'); return; }

  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  const ws = new WebSocket(`${proto}://${location.host}/api/ws?venue=${v.id}&token=${encodeURIComponent(state.token)}`);
  state.ws = ws;
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.t === 'msg') addMsg(m);
    else if (m.t === 'presence' && $('#online')) $('#online').textContent = `${m.online} here now`;
    else if (m.t === 'removed') document.querySelector(`.msg[data-id="${m.id}"]`)?.remove();
    else if (m.t === 'error') warn({
      BLOCKED_CONTENT: 'That message is not allowed.', PHONE_NUMBER: 'Nice try. Phone numbers stay out of the chat.',
      LOCATION_SHARING: 'Nice try. Live locations stay out of the chat.', PROMOTION: 'No sales pitches here.',
      RATE_LIMIT: 'Slow down, traveller.', MUTED: 'You are muted for a while after reports.', SIGN_IN: 'Please sign in first.'
    }[m.code] || 'Message not sent.');
  };
  ws.onclose = (e) => { if (e.code === 1008 || e.code === 4401) warn('Please sign in again to chat.'); };

  const send = () => {
    const i = $('#msgin'); const body = i.value.trim();
    if (!body || ws.readyState !== 1) return;
    warn(''); ws.send(JSON.stringify({ t: 'msg', venueId: v.id, body })); i.value = '';
  };
  $('#send').onclick = send;
  $('#msgin').onkeydown = (e) => { if (e.key === 'Enter') send(); };
}

boot();
})();
