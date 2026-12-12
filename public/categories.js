// One place for every venue category: label, icon, marker colour, the Ola Maps searches that find it, and the
// rules that decide whether a place really belongs to it. The browser (public/app.js) and the Worker
// (src/places.js) both import this file, so adding a category here adds it everywhere.
//
// Classification is confidence-based, not keyword-only. Each place gets a score per category from:
//   1. Ola place types (verified provider metadata), when Ola returns them   +0.50
//   2. The venue's name and address (incl. regional words, e.g. Malayalam)    +0.45
//   3. Which Ola search found it (search intent)                              +0.45
//   minus a hard penalty for known false friends ("Barbeque", "Bar Council", "airport lounge"…).
// A category is shown only at score >= SHOW_AT. "Strict" categories (BEVCO, kallu shops, rooftop, live music)
// also need a name or type match: an Ola search hit alone is never enough to label a place BEVCO.

export const SHOW_AT = 0.45;
export const HIGH_AT = 0.85;

export const CATEGORIES = [
  { id: 'bars', label: 'Bars', icon: '🍺', color: '#F59E0B', dbType: 'BAR', queries: ['bar'], types: ['bar'],
    name: /\b(bars?|tavern|saloon|tap ?room)\b|\bbar\s*(&|and)\b/i,
    not: /barbe(cue|que)|\bbar[- ]?b[- ]?q|barber|bar council|bar association|advocate|juice bar|snack bar|salad bar|chocolate|nail bar|brow bar|beauty|candy bar|bar ?code|milk bar|shake bar|soda bar|chaat/i },
  { id: 'pubs', label: 'Pubs', icon: '🍻', color: '#EF4444', dbType: 'PUB', queries: ['pub'], types: ['pub'],
    name: /\bpubs?\b|gastro ?pub|public house|brewpub/i, not: /\bpublic\b(?!\s*house)|publication|publisher|pubg/i },
  { id: 'cafes', label: 'Cafes', icon: '☕', color: '#A16207', dbType: 'CAFE', queries: ['cafe'], types: ['cafe', 'coffee_shop'],
    name: /caf[eé]|coffee|espresso|chai|tea ?(house|room)|roaster/i, not: /internet caf|cyber ?caf|net ?caf/i },
  { id: 'mrp', label: 'MRP / Liquor shops', short: 'MRP shops', icon: '🍷', color: '#7C3AED', dbType: 'PRIVATE_SHOP',
    queries: ['wine shop', 'liquor store'], types: ['liquor_store'],
    name: /wine ?(shop|store|mart)|liquor|beer ?(shop|store|parlou?r)|spirits|\bmrp\b|\bimfl\b|foreign liquor|tasmac|bottle ?(shop|store)|consumerfed|wines\b/i,
    not: /bevco|beverages corp|kerala state beverages|\bksbc\b|\bbevq\b|toddy|kallu/i },
  { id: 'bevco', label: 'BEVCO outlets', short: 'BEVCO', icon: '🍾', color: '#0D9488', dbType: 'BEVCO', strict: true,
    queries: ['bevco outlet', 'beverages corporation'], types: [],
    name: /bevco|\bbevq\b|\bksbc\b|kerala state beverages|beverages ?corp(oration)?/i, not: /consumerfed/i },
  { id: 'kallu', label: 'Kallu / Toddy shops', short: 'Kallu shops', icon: '🌴', color: '#65A30D', dbType: 'TODDY_SHOP', strict: true,
    queries: ['toddy shop', 'kallu shap'], types: [],
    name: /toddy|kallu|\bkall?u\s*sh?a+p|shaap|കള്ള്|കള്ളു|ഷാപ്പ്/i, not: /neera/i },
  { id: 'restaurants', label: 'Restaurants', icon: '🍽️', color: '#DB2777', dbType: 'RESTAURANT', queries: ['restaurant'], types: ['restaurant'],
    name: /restaurant|restro|dhaba|biryani|kitchen|eatery|bistro|diner|grill|\bmess\b|family ?dining|bhavan|food ?court/i, not: /cloud kitchen supplies/i },
  { id: 'nightclubs', label: 'Nightclubs', icon: '🎵', color: '#C026D3', dbType: 'NIGHTCLUB', queries: ['night club'], types: ['night_club'],
    name: /night ?club|disco(theque)?|\bclubbing\b/i,
    not: /rotary|lions club|cricket|tennis|golf|sports|gym|fitness|press club|book club|recreation club|yacht|health club/i },
  { id: 'lounges', label: 'Lounges', icon: '🍸', color: '#6366F1', dbType: 'LOUNGE', queries: ['lounge bar'], types: [],
    name: /lounge/i, not: /airport|executive lounge|business lounge|beauty|salon|spa\b|hair|waiting|railway|lounge wear|furniture/i },
  { id: 'rooftop', label: 'Rooftop bars', short: 'Rooftop', icon: '🌆', color: '#F97316', dbType: 'ROOFTOP', strict: true, queries: ['rooftop bar'], types: [],
    name: /roof ?top|sky ?(bar|lounge|deck)|terrace (bar|lounge|caf)|\bhigh ?(ultra )?lounge\b/i, not: /roofing|waterproof|sheet/i },
  { id: 'breweries', label: 'Breweries', icon: '🍺', color: '#B45309', dbType: 'BREWERY', queries: ['brewery', 'microbrewery'], types: ['brewery'],
    name: /brew(ery|eries|pub|house|ing|s\b| co)|micro ?brew|craft beer|taproom/i, not: /kombucha|coffee brew/i },
  { id: 'live', label: 'Live music', icon: '🎸', color: '#0EA5E9', dbType: 'LIVE_MUSIC', strict: true, queries: ['live music bar'], types: [],
    name: /live music|\bjazz\b|\bblues\b|unplugged|acoustic|music (bar|cafe|lounge)|\bgig\b/i, not: /music (school|academy|class|store|shop)|instrument/i },
  { id: 'entertainment', label: 'Entertainment', icon: '🎉', color: '#14B8A6', dbType: 'ENTERTAINMENT',
    queries: ['bowling alley', 'gaming arcade'], types: ['bowling_alley', 'amusement_park', 'amusement_center'],
    name: /bowling|arcade|game ?zone|gaming lounge|karaoke|comedy|escape room|amusement|snooker|pool (hall|club)|trampoline|go[- ]?kart|smaaash|timezone/i,
    not: /mobile game|software|academy/i },
  { id: 'nearby', label: 'Nearby', icon: '📍', color: '#2563EB', virtual: true },
  { id: 'favorites', label: 'Favorites', icon: '❤️', color: '#E11D48', virtual: true },
];

export const CATEGORY = Object.fromEntries(CATEGORIES.map((c) => [c.id, c]));
export const REAL_CATEGORIES = CATEGORIES.filter((c) => !c.virtual);

// What "Everything" / Nearby searches for when no category is picked: the core nightlife set (4 Ola calls).
export const DEFAULT_CATS = ['bars', 'pubs', 'cafes', 'mrp'];

// Venue types already stored in D1 (older rows and "Add a place"), mapped to categories.
export const TYPE_TO_CAT = {
  BAR: 'bars', HOTEL: 'bars', RESORT: 'bars', PUB: 'pubs', CAFE: 'cafes', RESTAURANT: 'restaurants',
  PRIVATE_SHOP: 'mrp', BEVCO: 'bevco', PREMIUM_BEVCO: 'bevco', TODDY_SHOP: 'kallu', NIGHTCLUB: 'nightclubs',
  LOUNGE: 'lounges', ROOFTOP: 'rooftop', BREWERY: 'breweries', LIVE_MUSIC: 'live', ENTERTAINMENT: 'entertainment',
};
export const VENUE_TYPES = Object.keys(TYPE_TO_CAT);

// Manual corrections: 'ola:<place id>' -> category ids. Wins over the automatic result.
export const CATEGORY_OVERRIDES = {};

// Ola types that make a nightlife label unlikely unless the name says otherwise.
const CONFLICT_TYPES = new Set(['school', 'university', 'hospital', 'doctor', 'lawyer', 'bank', 'atm', 'place_of_worship',
  'pharmacy', 'car_repair', 'gas_station', 'local_government_office', 'police', 'courthouse', 'hair_care', 'beauty_salon']);

// The Ola search queries for a set of categories, deduplicated, capped so one map move costs at most `cap` calls.
export function queriesFor(catIds, cap = 6) {
  if (!catIds.length) cap = Math.min(cap, DEFAULT_CATS.length); // the default view costs 4 calls
  const cats = (catIds.length ? catIds : DEFAULT_CATS).map((id) => CATEGORY[id]).filter((c) => c && !c.virtual);
  const out = [];
  const add = (q, cat) => { if (out.length < cap && !out.some((o) => o.q === q)) out.push({ q, cat: cat.id }); };
  for (const c of cats) add(c.queries[0], c); // first query of every category first,
  for (const c of cats) for (const q of c.queries.slice(1)) add(q, c); // then the extra ones while budget lasts
  return out;
}

// place: { name, address?, types?: string[], foundBy?: string[] (category ids whose search returned it), key?, dbType? }
// Returns { cats: [{ id, score, conf }], primary, ambiguous }.
export function classifyVenue(place) {
  const override = place.key && CATEGORY_OVERRIDES[place.key];
  if (override) {
    const cats = override.map((id) => ({ id, score: 1, conf: 'manual' }));
    return { cats, primary: cats[0]?.id ?? null, ambiguous: false };
  }
  const text = `${place.name || ''} ${place.address || ''}`;
  const nameOnly = String(place.name || '');
  const types = new Set((place.types || []).map((t) => String(t).toLowerCase()));
  const foundBy = new Set(place.foundBy || []);
  const conflict = [...types].some((t) => CONFLICT_TYPES.has(t));
  const fromDb = place.dbType && TYPE_TO_CAT[place.dbType];

  const cats = [];
  for (const c of REAL_CATEGORIES) {
    const nameHit = c.name.test(nameOnly) || (c.id === 'kallu' && c.name.test(text));
    const typeHit = c.types.some((t) => types.has(t));
    const intent = foundBy.has(c.id) || fromDb === c.id;
    let score = (typeHit ? 0.5 : 0) + (nameHit ? 0.45 : 0) + (intent ? 0.45 : 0);
    if (c.not.test(nameOnly)) score -= 1;
    if (conflict && !nameHit) score -= 0.5;
    if (c.strict && !nameHit && !typeHit && fromDb !== c.id) score = Math.min(score, 0.3);
    if (score >= SHOW_AT) cats.push({ id: c.id, score: Math.min(1, Number(score.toFixed(2))), conf: score >= HIGH_AT ? 'high' : 'medium' });
  }
  // BEVCO and kallu shops are their own categories: never also label them generic liquor shops or bars.
  const has = (id) => cats.some((x) => x.id === id);
  let final = cats;
  if (has('bevco')) final = final.filter((x) => !['mrp', 'bars'].includes(x.id));
  if (has('kallu')) final = final.filter((x) => !['mrp', 'bars', 'pubs'].includes(x.id));
  final.sort((a, b) => b.score - a.score);
  return { cats: final, primary: final[0]?.id ?? null, ambiguous: final.length === 0 || final[0].conf !== 'high' };
}

// Premium BEVCO outlets: self-service, wider range. Only when the name says so.
export const isPremiumBevco = (name) => /premium|elite|self[- ]?service/i.test(String(name || ''));

// Cities for the quick picker. Coordinates are city centres; zoom 12 shows the core nightlife areas.
export const CITIES = [
  ['Bengaluru', 'Karnataka', 12.9716, 77.5946], ['Mumbai', 'Maharashtra', 19.076, 72.8777],
  ['Delhi NCR', 'Delhi', 28.6139, 77.209], ['Hyderabad', 'Telangana', 17.385, 78.4867],
  ['Chennai', 'Tamil Nadu', 13.0827, 80.2707], ['Pune', 'Maharashtra', 18.5204, 73.8567],
  ['Goa', 'Goa', 15.5527, 73.7517], ['Kochi', 'Kerala', 9.9312, 76.2673],
  ['Thiruvananthapuram', 'Kerala', 8.5241, 76.9366], ['Kolkata', 'West Bengal', 22.5726, 88.3639],
  ['Ahmedabad', 'Gujarat', 23.0225, 72.5714], ['Jaipur', 'Rajasthan', 26.9124, 75.7873],
  ['Chandigarh', 'Chandigarh', 30.7333, 76.7794], ['Mysuru', 'Karnataka', 12.2958, 76.6394],
  ['Mangaluru', 'Karnataka', 12.9141, 74.856], ['Coimbatore', 'Tamil Nadu', 11.0168, 76.9558],
  ['Gurugram', 'Haryana', 28.4595, 77.0266], ['Noida', 'Uttar Pradesh', 28.5355, 77.391],
  ['Lucknow', 'Uttar Pradesh', 26.8467, 80.9462], ['Indore', 'Madhya Pradesh', 22.7196, 75.8577],
  ['Visakhapatnam', 'Andhra Pradesh', 17.6868, 83.2185], ['Bhubaneswar', 'Odisha', 20.2961, 85.8245],
  ['Guwahati', 'Assam', 26.1445, 91.7362], ['Shillong', 'Meghalaya', 25.5788, 91.8933],
  ['Kozhikode', 'Kerala', 11.2588, 75.7804], ['Thrissur', 'Kerala', 10.5276, 76.2144],
  ['Alappuzha', 'Kerala', 9.4981, 76.3388], ['Puducherry', 'Puducherry', 11.9416, 79.8083],
  ['Nagpur', 'Maharashtra', 21.1458, 79.0882], ['Dehradun', 'Uttarakhand', 30.3165, 78.0322],
].map(([name, state, lat, lng]) => ({ name, state, lat, lng }));

// India-wide default view when no location is known (no assumption that anyone is in Kerala).
export const INDIA_VIEW = { lat: 22.6, lng: 79.4, zoom: 4.2 };
