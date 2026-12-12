(() => {
'use strict';
const TYPES = {
  BEVCO: { label: 'BEVCO run', group: 'retail' }, PREMIUM_BEVCO: { label: 'Premium BEVCO', group: 'retail' },
  PRIVATE_SHOP: { label: 'Wine & beer shop', group: 'shops' }, BAR: { label: 'Bar', group: 'bars' }, PUB: { label: 'Pub', group: 'bars' },
  TODDY_SHOP: { label: 'Kallu shaap', group: 'toddy' }, CAFE: { label: 'Chill spot', group: 'cafes' },
  RESTAURANT: { label: 'Restaurant', group: 'restaurants' }, HOTEL: { label: 'Hotel bar', group: 'bars' }, RESORT: { label: 'Resort bar', group: 'bars' }
};
const GROUPS = {
  retail: ['#16B5A5', 'R'], bars: ['#FF5A4E', 'B'], toddy: ['#B6E04A', 'T'],
  cafes: ['#FFB627', 'C'], restaurants: ['#A78BFA', 'R'], shops: ['#53A8E8', 'W']
};
const FILTERS = [
  ['all', 'Everything'], ['bevco', 'BEVCO runs'], ['bars', 'Bars & pubs'], ['toddy', 'Kallu shaap'],
  ['cafes', 'Chill spots'], ['restaurants', 'Restaurants'], ['shops', 'Wine & beer shops']
];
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
const DEFAULT_CENTRE = { lat: 9.9312, lng: 76.2673, source: 'default' };
// India's extent, as [lng, lat] corners: southwest, then northeast. The map opens on Kochi until location is known.
const INDIA_BOUNDS = [[68.0, 6.5], [97.5, 35.7]];
const isInIndia = (lat, lng) => lat >= 6.5 && lat <= 35.7 && lng >= 68.0 && lng <= 97.5;
const state = {
  lastFit: null,
  category: 'all', q: '', radiusKm: 15, centre: { ...DEFAULT_CENTRE },
  venues: [], markers: new Map(), map: null, mapLoaded: false, centreMarker: null,
  searchId: 0, listLimit: 50, routeKey: null, activeVenueId: null, currentVenue: null,
  token: localStorage.getItem('kv_token'), name: localStorage.getItem('kv_name'), ws: null
};

// ---------- age gate ----------
const gate = $('#gate'), age = $('#age'), consent = $('#consent'), go = $('#go');
function syncGate() { const ok = age.checked && consent.checked; go.disabled = !ok; go.textContent = ok ? "Let's go" : 'Tick both to go'; }
age.onchange = consent.onchange = syncGate;
go.onclick = async () => {
  const status = $('#gate-status');
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10000);
  go.disabled = true;
  go.textContent = 'Checking…';
  status.textContent = '';
  try {
    const r = await fetch('/api/guest', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ageConfirmed: true, consent: true }),
      signal: controller.signal,
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.token) {
      throw new Error(j.error === 'SESSION_UNAVAILABLE'
        ? 'Chat sign-in is not set up on the server yet. You can still browse.'
        : 'Could not start a session. Please try again.');
    }
    state.token = j.token;
    state.name = j.name;
    localStorage.setItem('kv_token', j.token);
    localStorage.setItem('kv_name', j.name);
    $('#session-status').textContent = '';
    gate.classList.add('hide');
    if (state.currentVenue) {
      $('#msgs').replaceChildren();
      startChat(state.currentVenue);
    }
  } catch (e) {
    status.textContent = e.name === 'AbortError'
      ? 'Session setup timed out. You can still browse; chat and reviews need a session.'
      : (e.message || 'Could not start a session. You can still browse; chat and reviews need a session.');
    $('#session-status').textContent = 'Guest session unavailable. You can browse places, but chat and reviews need a session.';
    gate.classList.add('hide');
  } finally {
    clearTimeout(timeout);
    syncGate();
  }
};
if (state.token) gate.classList.add('hide');

function hasCoordinates(v) {
  return v.lat !== null && v.lat !== undefined && v.lng !== null && v.lng !== undefined
    && v.lat !== '' && v.lng !== '' && Number.isFinite(Number(v.lat)) && Number.isFinite(Number(v.lng));
}

function circleCoordinates(centre, radiusKm) {
  const radius = radiusKm / 6371.0088;
  const lat1 = centre.lat * Math.PI / 180;
  const lng1 = centre.lng * Math.PI / 180;
  const ring = [];
  for (let bearing = 0; bearing < 360; bearing += 5) {
    const theta = bearing * Math.PI / 180;
    const lat2 = Math.asin(Math.sin(lat1) * Math.cos(radius) + Math.cos(lat1) * Math.sin(radius) * Math.cos(theta));
    const lng2 = lng1 + Math.atan2(
      Math.sin(theta) * Math.sin(radius) * Math.cos(lat1),
      Math.cos(radius) - Math.sin(lat1) * Math.sin(lat2)
    );
    ring.push([lng2 * 180 / Math.PI, lat2 * 180 / Math.PI]);
  }
  ring.push(ring[0]);
  return ring;
}

// Ola Maps vector style, drawn with MapLibre GL (Ola's own web SDK is built on MapLibre and does the same:
// it adds api_key to every Ola request except images).
const OLA_STYLE = 'https://api.olamaps.io/tiles/vector/v1/styles/default-light-standard/style.json';
const olaRequest = (key) => (url, kind) => {
  // Same rule as Ola's own SDK: every map request except images carries the key. Ola serves the style, tiles,
  // fonts and sprites from more than one address, so matching only api.olamaps.io left parts of the map blank.
  try {
    const u = new URL(url, location.href);
    if (u.origin !== location.origin && kind !== 'Image' && !u.searchParams.has('api_key')) u.searchParams.set('api_key', key);
    return { url: u.toString() };
  } catch {
    return { url };
  }
};

// Map settings from the Worker (the Ola key). Fetched once; the map and the Ola place search both wait for it.
const configReady = fetch('/api/config').then((r) => r.json()).then((j) => { state.olaKey = j.olaKey || null; return j; })
  .catch(() => ({ olaKey: null }));

async function initMap() {
  const key = (await configReady).olaKey;
  if (!key) {
    $('#map').innerHTML = '<p class="fine" style="padding:2em">The map is switched off until the Ola Maps key is added. The venue list still works.</p>';
    return;
  }
  state.map = new maplibregl.Map({
    container: 'map',
    style: OLA_STYLE,
    transformRequest: olaRequest(key),
    attributionControl: { compact: true, customAttribution: '© <a href="https://maps.olakrutrim.com" target="_blank" rel="noopener">Ola Maps</a>' },
    center: [DEFAULT_CENTRE.lng, DEFAULT_CENTRE.lat],
    zoom: 11,
    // Keep the view within India.
    maxBounds: [[66.0, 5.0], [99.5, 37.5]]
  });
  state.map.addControl(new maplibregl.NavigationControl(), 'top-right');
  // If Ola refuses the key (wrong key, or this site's address isn't on the key's allowed list), say so on the map.
  let lastMapError = '';
  setTimeout(() => {
    if (state.mapLoaded || $('#map-msg')) return;
    const msg = document.createElement('p');
    msg.id = 'map-msg'; msg.className = 'fine map-msg';
    msg.textContent = `The Ola map did not load. ${lastMapError || 'No error was reported; check your connection.'}`;
    $('#map').append(msg);
  }, 12000);
  state.map.on('error', (e) => {
    const status = e?.error?.status;
    lastMapError = `${status ? `Error ${status}` : 'Error'}: ${e?.error?.message || 'unknown'}`.slice(0, 200);
    console.error('Map error', e?.error);
    // After the map is up, a failing piece (tiles, fonts, icons) leaves part of it blank: name what failed, once.
    if (state.mapLoaded) {
      if ($('#map-msg') || !e?.error?.url) return;
      let where = '';
      try { const u = new URL(e.error.url); where = `${u.hostname}${u.pathname.split('/').slice(0, 4).join('/')}`; } catch {}
      const msg = document.createElement('p');
      msg.id = 'map-msg'; msg.className = 'fine map-msg';
      msg.textContent = `Part of the map didn't load (${status || 'network error'} from ${where}). Tell the site owner this message.`;
      msg.onclick = () => msg.remove();
      $('#map').append(msg);
      return;
    }
    if (!(status === 401 || status === 403)) return;
    $('#map-msg')?.remove();
    const msg = document.createElement('p');
    msg.id = 'map-msg'; msg.className = 'fine map-msg';
    msg.textContent = `Ola Maps refused the key (error ${status}). Check the key and add ${location.host} to its allowed domains in Krutrim Cloud.`;
    $('#map').append(msg);
    console.error('Ola Maps error', e.error);
  });
  state.map.on('load', () => {
    state.map.addSource('search-radius', {
      type: 'geojson',
      data: { type: 'FeatureCollection', features: [] }
    });
    state.map.addLayer({
      id: 'search-radius-fill', type: 'fill', source: 'search-radius',
      paint: { 'fill-color': '#16B5A5', 'fill-opacity': 0.14 }
    });
    state.map.addLayer({
      id: 'search-radius-line', type: 'line', source: 'search-radius',
      paint: { 'line-color': '#1B1B2F', 'line-width': 2, 'line-dasharray': [2, 2] }
    });
    state.mapLoaded = true;
    updateMap();
  });
}

function showPreview(venue, lngLat) {
  if (!state.map || typeof maplibregl === 'undefined') return;
  if (!state.popup) {
    state.popup = new maplibregl.Popup({ closeButton: false, closeOnClick: false, offset: 22, maxWidth: '260px', className: 'venue-preview' });
  }
  state.popup.setLngLat(lngLat).setHTML(previewHtml(venue)).addTo(state.map);
}

function hidePreview() {
  state.popup?.remove();
}

function findCard(id) {
  return [...$('#list').querySelectorAll('[data-id]')].find((card) => card.dataset.id === String(id));
}

function setHighlighted(id, highlighted) {
  state.markers.get(String(id))?.getElement().classList.toggle('highlight', highlighted);
  findCard(id)?.classList.toggle('highlight', highlighted);
}

function updateMap() {
  if (!state.map || !state.mapLoaded) return;

  const ring = circleCoordinates(state.centre, state.radiusKm);
  state.map.getSource('search-radius').setData({
    type: 'Feature',
    properties: {},
    geometry: { type: 'Polygon', coordinates: [ring] }
  });

  state.markers.forEach((marker) => marker.remove());
  state.markers.clear();
  for (const venue of state.venues) {
    if (!hasCoordinates(venue)) continue;
    const type = TYPES[venue.type] || { label: venue.type, group: 'cafes' };
    const group = GROUPS[type.group];
    const element = document.createElement('div');
    element.className = 'pin';
    element.style.backgroundColor = group[0];
    element.textContent = group[1];
    element.title = venue.name;
    element.dataset.venueId = String(venue.id);
    const lngLat = [Number(venue.lng), Number(venue.lat)];
    element.addEventListener('mouseenter', () => {
      setHighlighted(venue.id, true);
      showPreview(venue, lngLat);
    });
    element.addEventListener('mouseleave', () => {
      setHighlighted(venue.id, false);
      hidePreview();
    });
    element.addEventListener('focus', () => showPreview(venue, lngLat));
    element.addEventListener('blur', hidePreview);
    element.addEventListener('click', () => navigateToVenue(venue.id));
    element.tabIndex = 0;
    element.setAttribute('role', 'button');
    element.setAttribute('aria-label', `${venue.name}, open details`);
    element.addEventListener('keydown', (e) => { if (e.key === 'Enter') navigateToVenue(venue.id); });
    const marker = new maplibregl.Marker({ element }).setLngLat(lngLat).addTo(state.map);
    state.markers.set(String(venue.id), marker);
  }

  state.centreMarker?.remove();
  const centreElement = document.createElement('div');
  centreElement.className = 'you-marker';
  centreElement.setAttribute('aria-label', 'You are here');
  const centreLabel = document.createElement('span');
  centreLabel.textContent = 'You are here';
  centreElement.appendChild(centreLabel);
  state.centreMarker = new maplibregl.Marker({ element: centreElement, anchor: 'bottom' })
    .setLngLat([state.centre.lng, state.centre.lat])
    .addTo(state.map);

  // Only re-frame the map when the search centre or radius changes. Category and text
  // searches keep the view the user is already looking at.
  const fitKey = `${state.centre.lat.toFixed(2)},${state.centre.lng.toFixed(2)},${state.radiusKm}`;
  if (fitKey !== state.lastFit) {
    state.lastFit = fitKey;
    const bounds = new maplibregl.LngLatBounds();
    ring.forEach((point) => bounds.extend(point));
    state.map.fitBounds(bounds, { padding: 48 });
  }
}

function renderList() {
  const total = state.venues.length;
  if (total) {
    $('#count').textContent = `${total} places within ${state.radiusKm} km`;
    $('#widen').hidden = true;
  } else {
    $('#count').textContent = state.radiusKm < 20
      ? `No places within ${state.radiusKm} km. Widen to 20 km?`
      : 'No places within 20 km.';
    $('#widen').hidden = state.radiusKm >= 20;
  }
  $('#list').innerHTML = state.venues.slice(0, state.listLimit).map((venue, index) => {
    const type = TYPES[venue.type] || { label: venue.type, group: 'cafes' };
    return `<li style="--i:${Math.min(index, 10)}"><button class="card" data-id="${esc(venue.id)}" type="button">
      <span class="card-top">
        <span class="tag" style="background:${GROUPS[type.group][0]}">${esc(type.label)}</span>
        <span class="distance">${distanceLabel(venue)}</span>
      </span>
      <span class="card-name">${esc(venue.name)}</span>
      <span class="card-meta">${esc(venue.address || 'Address not listed')}</span>
      ${cardDetails(venue)}
    </button></li>`;
  }).join('');
  $('#more').hidden = total <= state.listLimit;
}

function ratingLabel(venue) {
  if (venue.u_rating !== null && venue.u_rating !== undefined) return `${Number(venue.u_rating).toFixed(1)} ★ · ${venue.u_count || 0} ours`;
  if (venue.g_rating !== null && venue.g_rating !== undefined) return `${Number(venue.g_rating).toFixed(1)} ★ · Google`;
  return '';
}

function distanceLabel(venue) {
  return venue.distance_km === null || venue.distance_km === undefined ? '' : `${Number(venue.distance_km).toFixed(1)} km`;
}

function hoursSummary(venue) {
  if (Array.isArray(venue.g_hours) && venue.g_hours.length) return venue.g_hours[0];
  return venue.opening_hours || '';
}

// Compact facts shown on each list card, so people can judge a place before opening it.
function cardDetails(venue) {
  const facts = [];
  if (venue.source === 'user' && !venue.verified) facts.push('<span class="fact">Added by a user, not yet checked</span>');
  if (String(venue.source).startsWith('ola')) facts.push('<span class="fact">Ola Maps</span>');
  const rating = ratingLabel(venue);
  if (rating) facts.push(`<span class="fact fact-rating">${esc(rating)}</span>`);
  const hours = hoursSummary(venue);
  if (hours) facts.push(`<span class="fact">${esc(hours)}</span>`);
  const alcohol = venue.serves_alcohol === 'TAKEAWAY' ? 'Take-away only' : venue.serves_alcohol === 'YES' ? 'Serves alcohol' : '';
  if (alcohol) facts.push(`<span class="fact">${alcohol}</span>`);
  if (venue.phone) facts.push(`<span class="fact">${esc(venue.phone)}</span>`);
  const amenities = (venue.amenities || []).slice(0, 3).map((amenity) => `<span class="fact">${esc(amenity)}</span>`);
  const all = [...facts, ...amenities];
  return all.length ? `<span class="card-facts">${all.join('')}</span>` : '';
}

// Hover (or focus) preview on a map pin: name, type, distance, rating and hours.
function previewHtml(venue) {
  const type = TYPES[venue.type] || { label: venue.type, group: 'cafes' };
  const rating = ratingLabel(venue);
  const hours = hoursSummary(venue);
  return `<div class="preview">
    <span class="tag" style="background:${GROUPS[type.group][0]}">${esc(type.label)}</span>
    <strong>${esc(venue.name)}</strong>
    <span>${[distanceLabel(venue), rating].filter(Boolean).map(esc).join(' · ')}</span>
    ${hours ? `<span>${esc(hours)}</span>` : ''}
    <span class="preview-open">Open for details</span>
  </div>`;
}

async function searchVenues() {
  const searchId = ++state.searchId;
  const params = new URLSearchParams({
    radius: String(state.radiusKm),
    category: state.category,
    q: state.q.slice(0, 60)
  });
  if (state.centre.source === 'user') {
    params.set('lat', String(state.centre.lat));
    params.set('lng', String(state.centre.lng));
  }
  $('#count').textContent = 'Finding nearby places on Ola Maps…';
  try {
    // Venues come from Ola Maps (via the Worker), plus places travellers added.
    const response = await fetch(`/api/places?${params}`);
    const result = await response.json().catch(() => ({}));
    if (searchId !== state.searchId) return;
    if (!response.ok) {
      const why = result.error === 'NO_MAP_KEY'
        ? 'Places come from Ola Maps, and the Ola Maps key is not set on this site yet.'
        : result.error === 'OLA_ERROR'
          ? `Ola Maps refused the search (error ${result.olaStatus || 'unknown'}). ${[401, 403].includes(result.olaStatus) ? `Check the key and add ${location.host} to its allowed domains in Krutrim Cloud.` : 'Try again in a moment.'}`
          : `Could not load places (${response.status}). Try again in a moment.`;
      state.venues = [];
      renderList();
      $('#count').textContent = why;
      console.error('Place search failed', result);
      return;
    }
    state.centre = result.centre;
    state.venues = result.venues;
    state.radiusKm = result.radiusKm;
    state.listLimit = 50;
    renderList();
    updateMap();
  } catch (error) {
    if (searchId === state.searchId) $('#count').textContent = 'Could not load places. Try again in a moment.';
    console.error(error);
  }
}

// An Ola place gets saved the first time it is opened, then it behaves like any other venue.
async function saveOlaPlace(venue) {
  const r = await fetch('/api/venues/from-map', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ placeId: venue.placeId, name: venue.name, type: venue.type, address: venue.address, lat: venue.lat, lng: venue.lng })
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.id) throw new Error(j.error || `Could not open this place (${r.status})`);
  state.markers.get(String(venue.id))?.remove();
  state.markers.delete(String(venue.id));
  venue.id = j.id; venue.source = 'ola-saved';
  return j.id;
}

function setDefaultLocation() {
  state.centre = { ...DEFAULT_CENTRE };
  $('#location-status').textContent = 'Location is off. Showing places around Kochi. Allow location to see places near you.';
  searchVenues();
  updateVenueDistance();
}

// Live location, like ParkPal: ask once, then follow the person as they move. The "You are here" pin moves with
// them, and nearby places are searched again after they have moved about 400 m. Coordinates stay in the browser
// except as the centre of the place search; they are never stored.
let locationWatch = null;
let lastSearchedAt = null;

function movedKm(a, b) {
  if (!a || !b) return Infinity;
  const r = (d) => d * Math.PI / 180;
  const x = Math.sin(r(b.lat - a.lat) / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(r(b.lng - a.lng) / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(x), Math.sqrt(1 - x));
}

function onPosition(position, { recentre = false } = {}) {
  const { latitude, longitude } = position.coords;
  if (!isInIndia(latitude, longitude)) {
    if (state.centre.source !== 'user') {
      setDefaultLocation();
      $('#location-status').textContent = "You're outside India. Showing places around Kochi.";
    }
    return;
  }
  const first = state.centre.source !== 'user';
  state.centre = { lat: latitude, lng: longitude, source: 'user' };
  state.centreMarker?.setLngLat([longitude, latitude]);
  updateVenueDistance();
  if (first || recentre || movedKm(lastSearchedAt, state.centre) > 0.4) {
    lastSearchedAt = { ...state.centre };
    $('#location-status').textContent = `Live location on. Showing places within ${state.radiusKm} km of you.`;
    searchVenues();
  }
  if ((first || recentre) && state.map) state.map.flyTo({ center: [longitude, latitude], zoom: 14 });
}

function onLocationError(error) {
  if (state.centre.source === 'user') return; // keep the last known position
  setDefaultLocation();
  if (error?.code === 1) {
    $('#location-status').textContent = 'Location is blocked. Allow location for this site in your browser settings to see places near you. Showing Kochi for now.';
  }
}

function requestLocation({ recentre = false } = {}) {
  if (!navigator.geolocation) {
    setDefaultLocation();
    return;
  }
  $('#location-status').textContent = 'Finding your live location…';
  navigator.geolocation.getCurrentPosition((p) => onPosition(p, { recentre }), onLocationError,
    { enableHighAccuracy: true, timeout: 12000, maximumAge: 30000 });
  if (locationWatch === null) {
    locationWatch = navigator.geolocation.watchPosition((p) => onPosition(p), () => {},
      { enableHighAccuracy: true, timeout: 20000, maximumAge: 15000 });
  }
}

async function navigateToVenue(id) {
  const venue = state.venues.find((item) => String(item.id) === String(id));
  if (venue && String(venue.id).startsWith('ola:')) {
    try {
      id = await saveOlaPlace(venue);
      renderList(); updateMap();
    } catch (error) {
      $('#count').textContent = error.message;
      return;
    }
  }
  if (venue && hasCoordinates(venue) && state.map) {
    state.map.flyTo({ center: [Number(venue.lng), Number(venue.lat)], zoom: 15 });
  }
  const target = `#/venue/${encodeURIComponent(id)}`;
  if (location.hash === target) {
    routeFromHash();
    return;
  }
  history.pushState({ kvVenueRoute: true }, '', target);
  routeFromHash();
}

// ---------- filters ----------
const chips = $('#chips');
chips.innerHTML = FILTERS.map(([id, l]) => `<button class="chip pop" data-f="${id}" aria-pressed="${id === 'all'}">${l}</button>`).join('');
chips.onclick = (e) => {
  const b = e.target.closest('[data-f]'); if (!b) return;
  state.category = b.dataset.f;
  chips.querySelectorAll('.chip').forEach((c) => c.setAttribute('aria-pressed', c === b));
  searchVenues();
};
let queryTimer;
$('#q').addEventListener('input', (e) => {
  clearTimeout(queryTimer);
  queryTimer = setTimeout(() => {
    state.q = e.target.value;
    searchVenues();
  }, 300);
});
$('#radius').addEventListener('change', (e) => {
  state.radiusKm = Number(e.target.value);
  if (state.centre.source === 'user') $('#location-status').textContent = `Showing places within ${state.radiusKm} km of you`;
  searchVenues();
});
$('#locate').addEventListener('click', () => requestLocation({ recentre: true }));
$('#widen').addEventListener('click', () => {
  state.radiusKm = 20;
  $('#radius').value = '20';
  if (state.centre.source === 'user') $('#location-status').textContent = 'Showing places within 20 km of you';
  searchVenues();
});
$('#more').addEventListener('click', () => {
  state.listLimit += 50;
  renderList();
});
$('#list').addEventListener('click', (e) => {
  const card = e.target.closest('button[data-id]');
  if (!card) return;
  const venue = state.venues.find((item) => String(item.id) === card.dataset.id);
  if (venue && hasCoordinates(venue) && state.map) {
    state.map.flyTo({ center: [Number(venue.lng), Number(venue.lat)], zoom: 15 });
  }
  navigateToVenue(card.dataset.id);
});
$('#list').addEventListener('pointerover', (e) => {
  const card = e.target.closest('button[data-id]');
  if (card && !card.contains(e.relatedTarget)) setHighlighted(card.dataset.id, true);
});
$('#list').addEventListener('pointerout', (e) => {
  const card = e.target.closest('button[data-id]');
  if (card && !card.contains(e.relatedTarget)) setHighlighted(card.dataset.id, false);
});

// ---------- venue page and hash routing ----------
const homeView = $('#home-view');
const venuePage = $('#venue-page');

function closeVenuePage() {
  stopChatTimers();
  if (state.ws) {
    const ws = state.ws;
    state.ws = null;
    ws.close();
  }
  state.activeVenueId = null;
  state.currentVenue = null;
}

function routeFromHash() {
  const match = location.hash.match(/^#\/venue\/(\d+)$/);
  const lounge = location.hash === '#/lounge';
  const venueId = lounge ? '0' : match ? match[1] : null;
  const routeKey = venueId ? `venue:${venueId}` : 'home';
  if (state.routeKey === routeKey) {
    if (!venueId && state.map) requestAnimationFrame(() => { state.map.resize(); updateMap(); });
    return;
  }
  state.routeKey = routeKey;

  if (!venueId) {
    closeVenuePage();
    homeView.hidden = false;
    venuePage.hidden = true;
    if (state.map) requestAnimationFrame(() => { state.map.resize(); updateMap(); });
    return;
  }

  closeVenuePage();
  state.activeVenueId = venueId;
  homeView.hidden = true;
  venuePage.hidden = false;
  venuePage.innerHTML = '<p>Loading venue…</p>';
  window.scrollTo(0, 0);
  if (lounge) renderLounge(); else loadVenue(venueId);
}

function backToHome() {
  if (history.state?.kvVenueRoute) {
    history.back();
  } else {
    history.replaceState({ kvHomeRoute: true }, '', '#/');
    routeFromHash();
  }
}

function distanceFromCentre(venue) {
  if (!hasCoordinates(venue)) return null;
  const radians = (degrees) => degrees * Math.PI / 180;
  const lat1 = radians(state.centre.lat), lat2 = radians(Number(venue.lat));
  const deltaLat = lat2 - lat1, deltaLng = radians(Number(venue.lng) - state.centre.lng);
  const a = Math.sin(deltaLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(deltaLng / 2) ** 2;
  return 6371.0088 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function updateVenueDistance() {
  const target = $('#venue-distance');
  if (!target || !state.currentVenue) return;
  const distance = distanceFromCentre(state.currentVenue);
  target.textContent = distance === null ? 'Distance unavailable'
    : `${distance.toFixed(1)} km from ${state.centre.source === 'user' ? 'you' : 'Kochi'}`;
}

function safeWebsite(value) {
  if (!value) return null;
  try {
    const url = new URL(/^[a-z][a-z\d+.-]*:/i.test(value) ? value : `https://${value}`);
    return ['http:', 'https:'].includes(url.protocol) ? url.href : null;
  } catch {
    return null;
  }
}

function renderVenue(v) {
  const type = TYPES[v.type] || { label: v.type, group: 'cafes' };
  const hours = Array.isArray(v.g_hours) && v.g_hours.length
    ? v.g_hours.map(esc).join('<br>') : esc(v.opening_hours || 'Unknown, call ahead');
  const directions = new URL('https://www.openstreetmap.org/directions');
  directions.searchParams.set('engine', 'fossgis_osrm_car');
  directions.searchParams.set('route', `${state.centre.lat},${state.centre.lng};${v.lat},${v.lng}`);
  const googleReviews = v.google_place_id
    ? `https://www.google.com/maps/place/?q=place_id:${encodeURIComponent(v.google_place_id)}`
    : `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${v.name} ${v.address || ''}`.trim())}`;
  const website = safeWebsite(v.website);
  const alcohol = v.serves_alcohol === 'TAKEAWAY' ? 'Take-away only'
    : v.serves_alcohol === 'YES' ? 'Yes' : v.serves_alcohol === 'NO' ? 'No' : 'Unknown';
  const userRating = v.u_rating !== null && v.u_rating !== undefined;
  const ourRating = userRating ? `${Number(v.u_rating).toFixed(1)} / 5 · ${v.u_count || 0} reviews` : `No ratings yet · ${v.u_count || 0} reviews`;

  venuePage.innerHTML = `
    <header class="venue-header">
      <button class="venue-back pop" type="button" data-action="back">Back</button>
      <div class="venue-title">
        <span class="tag" style="background:${GROUPS[type.group][0]}">${esc(type.label)}</span>
        <h1>${esc(v.name)}</h1>
      </div>
    </header>
    ${v.name_ml ? `<div class="muted">${esc(v.name_ml)}</div>` : ''}
    ${LINGO[v.type] ? `<div class="box lingo"><b>Local lingo, decoded</b><br>${esc(LINGO[v.type])}</div>` : ''}
    <section class="venue-section">
      <h2>At a glance</h2>
      <div class="kv"><span>Distance</span><b id="venue-distance"></b></div>
      <div class="kv"><span>Address</span><b>${esc(v.address || 'Not listed')}</b></div>
      ${v.phone ? `<div class="kv"><span>Phone</span><b><a href="tel:${encodeURIComponent(v.phone)}">${esc(v.phone)}</a></b></div>` : ''}
      ${website ? `<div class="kv"><span>Website</span><b><a href="${esc(website)}" target="_blank" rel="noopener">${esc(v.website)}</a></b></div>` : ''}
      <div class="kv"><span>Hours</span><b>${hours}</b></div>
      <div class="kv"><span>Alcohol policy</span><b>${alcohol}</b></div>
      <div class="kv"><span>Been here</span><b>${v.visited || 0} travellers</b></div>
      ${(v.amenities || []).length ? `<div class="amenities">${v.amenities.map((amenity) => `<span class="tag">${esc(amenity)}</span>`).join(' ')}</div>` : ''}
    </section>
    <section class="venue-section">
      <h2>Ratings</h2>
      <div class="rating-row"><b>Our average</b><span>${ourRating}</span></div>
      ${v.g_rating !== null && v.g_rating !== undefined ? `<div class="rating-row"><b>Google rating</b><span>${Number(v.g_rating).toFixed(1)} / 5 · ${v.g_count || 0} ratings</span></div>` : ''}
      <a class="google-link" href="${googleReviews}" target="_blank" rel="noopener">Read reviews on Google</a>
    </section>
    <div class="btnrow">
      <a class="btn teal pop" href="${esc(directions.href)}" target="_blank" rel="noopener">Take me</a>
      <button class="btn lime pop" type="button" data-action="chat">Join the chat</button>
    </div>
    <div class="dry"><b>Dry day alert.</b> States have dry days and hours change. Check before you trek.</div>
    <section class="chat" id="chat">
      <h3>The Table <span class="muted" id="online">${v.online || 0} here now</span></h3>
      <div class="rules"><b>House rules:</b> be nice. No phone numbers, live locations or sales pitches.</div>
      <div id="chat-status" class="action-status" role="status" aria-live="polite"></div>
      <div class="msgs" id="msgs" aria-live="polite"></div><div id="warn"></div>
      <div class="compose"><input id="msgin" maxlength="500" placeholder="Say something nice (or useful)" aria-label="Message"><button id="send" class="pop" type="button">Send</button></div>
      <div class="compose" style="border-top:0;padding-top:0"><button id="stamp" class="pop" type="button" style="background:var(--lime);flex:1">I'm here. Stamp me!</button></div>
    </section>
    <section class="venue-section">
      <h2>What travellers say</h2>
      <div id="revs"></div>
      <div id="review-status" class="action-status" role="status" aria-live="polite"></div>
      <form class="review" id="revform">
        <select id="stars" aria-label="Stars"><option value="5">5 stars</option><option value="4">4 stars</option><option value="3">3 stars</option><option value="2">2 stars</option><option value="1">1 star</option></select>
        <textarea id="revtext" maxlength="800" placeholder="Tell fellow travellers what to expect"></textarea>
        <button type="submit" class="pop">Add my review</button>
      </form>
    </section>`;
  updateVenueDistance();
  loadReviews(v.id);
  startChat(v);
}

// The common chat: one room for everyone on the site, on top of each venue's own chat.
async function renderLounge() {
  state.currentVenue = null;
  venuePage.innerHTML = `<button class="venue-back pop" type="button" data-action="back">Back</button>
    <section class="chat lounge" id="chat">
      <h2>The Lounge <span class="muted" id="online">… here now</span></h2>
      <p class="fine">One big table for everyone: plans, tips, "is it a dry day?" questions. Each place also has its own chat.</p>
      <div class="rules"><b>House rules:</b> be nice. No phone numbers, live locations or sales pitches.</div>
      <div id="chat-status" class="action-status" role="status" aria-live="polite"></div>
      <div class="msgs" id="msgs" aria-live="polite"></div><div id="warn"></div>
      <div class="compose"><input id="msgin" maxlength="500" placeholder="Say hi to everyone" aria-label="Message"><button id="send" class="pop" type="button">Send</button></div>
    </section>`;
  fetch('/api/lounge').then((r) => r.json()).then((j) => {
    if (state.activeVenueId === '0' && $('#online')) $('#online').textContent = `${j.online || 0} here now`;
  }).catch(() => {});
  startChat({ id: 0 });
}

async function loadVenue(id) {
  try {
    const response = await fetch(`/api/venues/${encodeURIComponent(id)}`);
    if (!response.ok) throw new Error(`Could not load venue: ${response.status}`);
    const venue = await response.json();
    if (state.activeVenueId !== id) return;
    state.currentVenue = venue;
    renderVenue(venue);
  } catch (error) {
    if (state.activeVenueId === id) venuePage.innerHTML = `<button class="venue-back pop" type="button" data-action="back">Back</button><p>Could not load this place. Try again.</p>`;
    console.error(error);
  }
}

venuePage.addEventListener('click', (e) => {
  const action = e.target.closest('[data-action]')?.dataset.action;
  if (action === 'back') backToHome();
  if (action === 'chat') $('#chat')?.scrollIntoView({ behavior: 'smooth' });
  if (e.target.closest('#stamp') && state.currentVenue) checkIn(state.currentVenue.id);
});
venuePage.addEventListener('submit', (e) => {
  if (e.target.id !== 'revform' || !state.currentVenue) return;
  e.preventDefault();
  postReview(state.currentVenue.id);
});

if (!location.hash) history.replaceState({ kvHomeRoute: true }, '', '#/');
window.addEventListener('popstate', routeFromHash);
window.addEventListener('hashchange', routeFromHash);

async function loadReviews(id) {
  try {
    const response = await fetch(`/api/venues/${encodeURIComponent(id)}/reviews`);
    if (!response.ok) throw new Error('Could not load reviews. Try again.');
    const j = await response.json();
    if (state.activeVenueId !== String(id)) return;
    $('#revs').innerHTML = j.reviews.length
      ? j.reviews.map((r) => `<div class="rev"><b>${esc(r.name)}</b> · ${r.stars}/5<div>${esc(r.body || '')}</div></div>`).join('')
      : '<div class="muted">Be the first to review this place.</div>';
  } catch (error) {
    if (state.activeVenueId === String(id)) setActionStatus('#review-status', error.message || 'Could not load reviews. Try again.', true);
  }
}
const auth = () => ({ 'Content-Type': 'application/json', Authorization: 'Bearer ' + (state.token || '') });
function warn(msg) { const w = $('#warn'); if (w) w.innerHTML = msg ? `<div class="warn">${esc(msg)}</div>` : ''; }
function setActionStatus(selector, message, isError = false) {
  const el = $(selector);
  if (!el) return;
  el.textContent = message;
  el.classList.toggle('error', isError);
}
function requireSignIn(message) {
  state.token = null;
  state.name = null;
  localStorage.removeItem('kv_token');
  localStorage.removeItem('kv_name');
  // Keep the boxes ticked: the person has already confirmed them, so they shouldn't tick again.
  syncGate();
  $('#gate-status').textContent = message;
  gate.classList.remove('hide');
}

async function postReview(id) {
  if (!state.token) {
    requireSignIn('Confirm your age and privacy consent to post a review.');
    return;
  }
  const button = $('#revform button[type="submit"]');
  button.disabled = true;
  button.textContent = 'Posting…';
  setActionStatus('#review-status', '');
  try {
    const r = await fetch(`/api/venues/${encodeURIComponent(id)}/reviews`, {
      method: 'POST',
      headers: auth(),
      body: JSON.stringify({ stars: $('#stars').value, body: $('#revtext').value }),
    });
    const result = await r.json().catch(() => ({}));
    if (r.status === 401 || result.error === 'SIGN_IN') {
      requireSignIn('Your session expired. Confirm your age and privacy consent again to continue.');
      return;
    }
    if (!r.ok) {
      const messages = {
        BAD_STARS: 'Choose a rating from 1 to 5 stars.',
        BLOCKED_CONTENT: 'That review contains content that is not allowed.',
        PHONE_NUMBER: 'Phone numbers cannot be included in reviews.',
        LOCATION_SHARING: 'Live locations cannot be included in reviews.',
        PROMOTION: 'Promotional reviews are not allowed.',
      };
      throw new Error(messages[result.error] || 'Could not post your review. Please try again.');
    }
    $('#revtext').value = '';
    setActionStatus('#review-status', 'Your review was posted.');
    await loadReviews(id);
  } catch (error) {
    setActionStatus('#review-status', error.message || 'Could not post your review. Check your connection and try again.', true);
  } finally {
    button.disabled = false;
    button.textContent = 'Add my review';
  }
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

// One chat engine for both rooms: a venue's own chat (v.id > 0) and the common lounge (v.id = 0).
// Reconnects by itself after network drops, and pings every 30 s so idle sockets stay open on mobile.
var CHAT_ERRORS = {
  BLOCKED_CONTENT: 'That message is not allowed.', PHONE_NUMBER: 'Nice try. Phone numbers stay out of the chat.',
  LOCATION_SHARING: 'Nice try. Live locations stay out of the chat.', PROMOTION: 'No sales pitches here.',
  RATE_LIMIT: 'Slow down, traveller.', MUTED: 'You are muted for a while after reports.', SIGN_IN: 'Please sign in first.',
  BAD_LENGTH: 'Keep it under 500 characters.'
};
function isLounge(v) { return String(v.id) === '0'; }
var chatTimers = { ping: null, retry: null };
function stopChatTimers() {
  clearInterval(chatTimers.ping); clearTimeout(chatTimers.retry);
  chatTimers = { ping: null, retry: null };
}

async function startChat(v) {
  const room = String(v.id);
  const stillHere = () => state.activeVenueId === room;
  const send = () => {
    const input = $('#msgin');
    const body = input.value.trim();
    if (!body) return;
    if (!state.token) {
      requireSignIn('Confirm your age and privacy consent to join the chat.');
      return;
    }
    if (!state.ws || state.ws.readyState !== WebSocket.OPEN) {
      setActionStatus('#chat-status', 'Chat is reconnecting. Your message was not sent.', true);
      return;
    }
    warn('');
    state.ws.send(JSON.stringify({ t: 'msg', body }));
    input.value = '';
  };
  $('#send').onclick = send;
  $('#msgin').onkeydown = (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      send();
    }
  };

  const seen = new Set();
  const showMsg = (m) => { if (seen.has(m.id)) return; seen.add(m.id); addMsg(m); };
  const loadHistory = async () => {
    try {
      const response = await fetch(isLounge(v) ? '/api/lounge/messages' : `/api/venues/${encodeURIComponent(v.id)}/messages`);
      if (!response.ok) throw new Error(`Could not load chat history (${response.status}).`);
      const j = await response.json();
      if (stillHere()) j.messages.forEach(showMsg);
    } catch (error) {
      if (stillHere()) setActionStatus('#chat-status', error.message || 'Could not load chat history.', true);
    }
  };
  await loadHistory();
  if (!stillHere()) return;
  if (!state.token) {
    setActionStatus('#chat-status', 'Confirm your age and privacy consent to join the chat.');
    return;
  }
  try {
    const session = await fetch('/api/session', { headers: auth() });
    if (!stillHere()) return;
    if (session.status === 401) {
      requireSignIn('Your session expired. Confirm your age and privacy consent again to continue.');
      return;
    }
    if (!session.ok) throw new Error('Could not verify your session.');
  } catch (error) {
    if (stillHere()) setActionStatus('#chat-status', error.message || 'Could not verify your session. Check your connection and try again.', true);
    return;
  }

  let attempt = 0;
  const connect = () => {
    if (!stillHere() || !state.token) return;
    stopChatTimers();
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    const where = isLounge(v) ? 'room=lounge' : `venue=${encodeURIComponent(v.id)}`;
    const ws = new WebSocket(`${proto}://${location.host}/api/ws?${where}&token=${encodeURIComponent(state.token)}`);
    state.ws = ws;
    setActionStatus('#chat-status', attempt ? 'Reconnecting…' : 'Connecting to the chat…');
    ws.onopen = () => {
      if (!stillHere() || state.ws !== ws) return;
      const reconnected = attempt > 0;
      attempt = 0;
      setActionStatus('#chat-status', 'Connected. Say hello!');
      chatTimers.ping = setInterval(() => { if (ws.readyState === WebSocket.OPEN) ws.send('ping'); }, 30000);
      if (reconnected) loadHistory(); // pick up anything said while we were away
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
      state.ws = null;
      stopChatTimers();
      if (e.code === 1008 || e.code === 4001) { requireSignIn('Confirm your age and privacy consent again to continue.'); return; }
      // Back off: 1 s, 2 s, 4 s … up to 30 s. Stops when the person leaves the page.
      const wait = Math.min(30000, 1000 * 2 ** attempt++);
      setActionStatus('#chat-status', `Chat disconnected. Reconnecting in ${Math.round(wait / 1000)} s…`, true);
      chatTimers.retry = setTimeout(connect, wait);
    };
    ws.onerror = () => { /* onclose follows and handles the retry */ };
  };
  connect();
}

if (typeof maplibregl !== 'undefined') initMap();
else $('#map').innerHTML = '<p class="fine" style="padding:2em">The map could not load. The venue list still works.</p>';
searchVenues();
// Community suggestions: a person adds a place at the map centre. It shows as "not yet checked".
const SUGGEST_ERRORS = {
  SIGN_IN: 'Tick the age and privacy boxes first (refresh to see them).',
  DUPLICATE: 'That place is already listed here.',
  TOO_MANY: 'You have added enough places today. Try again tomorrow.',
  OUTSIDE_KERALA: 'Move the map inside India first.',
  BAD_NAME: 'Give the place a name of 2 to 80 characters.',
};

function openSuggest() {
  if (!state.token) { $('#location-status').textContent = SUGGEST_ERRORS.SIGN_IN; return; }
  if (!state.map) { $('#location-status').textContent = 'Adding a place needs the map. It is not available right now.'; return; }
  const c = state.map.getCenter();
  $('#suggest-form').reset();
  $('#suggest-msg').textContent = `This place is added at the map centre (${c.lat.toFixed(4)}, ${c.lng.toFixed(4)}). Move the map there first.`;
  $('#suggest-dialog').showModal();
  $('#s-name').focus();
}

async function submitSuggestion(event) {
  event.preventDefault();
  const c = state.map.getCenter();
  const r = await fetch('/api/venues', {
    method: 'POST',
    headers: auth(),
    body: JSON.stringify({ name: $('#s-name').value, type: $('#s-type').value, address: $('#s-address').value, lat: c.lat, lng: c.lng }),
  });
  if (r.ok) {
    $('#suggest-dialog').close();
    $('#location-status').textContent = 'Thanks. Your place is listed and marked as not yet checked.';
    searchVenues();
    return;
  }
  const code = (await r.json().catch(() => ({}))).error;
  $('#suggest-msg').textContent = SUGGEST_ERRORS[code] || 'Could not add that place. Check the name and try again.';
}

$('#suggest-open').addEventListener('click', openSuggest);
$('#suggest-form').addEventListener('submit', submitSuggestion);
$('#suggest-cancel').addEventListener('click', () => $('#suggest-dialog').close());

requestLocation();
routeFromHash();
})();
