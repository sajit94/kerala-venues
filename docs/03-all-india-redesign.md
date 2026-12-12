# All-India map-first redesign (Dec 2026)

## Layout (modelled on ParkPal)
- Compact header (logo, city picker, common chat, light/dark).
- Home: edge-to-edge Ola map, floating search, horizontally scrolling category chips, round locate + zoom controls, "+" to add a place.
- Picking a category (or "Show list") animates into an exact 50/50 vertical split: map on top, venue list below (scrolls on its own). Desktop uses the same vertical split with a card grid.
- A venue opens full-screen (`#/venue/<id>`). Back restores map position, zoom, categories, filters, list scroll and the highlighted venue.

## Venue discovery
- Source: Ola Maps Places Text Search, called by the Worker (`/api/places`), never scraped.
- The browser asks only for the visible area and only for categories that area hasn't been searched for yet (debounced 450 ms, nothing below zoom 10).
- Worker snaps each view to a grid and caches it for 15 minutes so visitors share results. Max 6 Ola calls per request; default view costs 4.
- Results are deduplicated by Ola place id and by same name within 100 m.

## Categories and classification
`public/categories.js` is the single registry (used by browser and Worker). Each place is scored per category from Ola place types (+0.5), name/address incl. Malayalam (+0.45), and which search found it (+0.45), minus penalties for false friends (Barbeque, Bar Council, airport lounge, Public Library…). Shown at >= 0.45; "medium" labels show a "?" and the venue page flags them. BEVCO, kallu shops, rooftop and live music need a name or type match. `CATEGORY_OVERRIDES` holds manual corrections.

## Not stored
Live location stays in the browser (memory only). Favorites live in localStorage on the device. The last map view (3 decimals) is kept in sessionStorage for the tab only.
