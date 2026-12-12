[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/sajit94/kerala-venues)

## Setup after deploy

In **Workers & Pages → kerala-venues → Settings → Variables and Secrets**, set `OLA_MAPS_KEY` as a secret (`SITE_SECRET` is optional: without it the Worker makes its own session secret once and keeps it in D1).
`OLA_MAPS_KEY` is an Ola Maps browser key from Krutrim Cloud; restrict it there to this site's domain. Without it the map is hidden and the list and chat still work. Then run the database migration once:

```bash
npx wrangler d1 migrations apply kerala-venues --remote
```

# Night Out India (repo: kerala-venues): site on Cloudflare

Guide to bars, pubs, cafes and wine shops anywhere in India, found live on Ola Maps around you.
Each venue has ratings, hours, a live chat room and check-in "stamps". Information only: no sales.

**Stack:** Cloudflare Worker (API) + static assets (`public/`) + D1 (SQLite database) +
Durable Objects (one live chat room per venue, plus one common chat "the Lounge" at `#/lounge`) + MapLibre GL JS drawing Ola Maps vector tiles + Google Places (New) (ratings and hours).

## Finding places near you

The browser asks to use your location to find nearby venues; your coordinates are used for that search and are never stored. If location is unavailable, the app shows places around Kochi. Choose a 5, 10, 15 or 20 km radius, filter Everything, BEVCO runs, bars and pubs, toddy shops, chill spots, restaurants or wine and beer shops, and search by name, address or Malayalam name.

## 1. One-time setup

```bash
npm install
npx wrangler login
```

For local development, copy `.dev.vars.example` to `.dev.vars` and set a long random `SITE_SECRET`.

```bash
npx wrangler secret put SITE_SECRET            # optional for deployments managed outside the dashboard
```

## Get the real data

```bash
npm run migrate:local && npm run seed:sample -- --local    # local dev database
npm run migrate && npm run seed:sample                     # production (14 placeholder venues)
```

Load real venues from OpenStreetMap (free, no key):

```bash
npm run ingest:osm                  # or: npm run ingest:osm -- --file kerala.json
```

Add Google ratings, hours and place IDs (run monthly; Google allows caching most fields for 30 days):

The Google Places step stores rating, count, hours and place ID only; it does not fetch or store reviews. It uses the Places API, so keep `--limit` within your free allowance.

```bash
GOOGLE_API_KEY=your-places-key npm run ingest:google -- --limit 200
```

Create a Google Places (New) API key in Google Cloud Console, enable that API, and restrict the key to it. The script keeps only rating, count, hours and place ID; the app links to Google for reviews instead of fetching them.

## 3. Run locally

```bash
echo "SITE_SECRET=dev-secret" > .dev.vars          # local only; .dev.vars is git-ignored
npm run migrate:local && npm run seed:sample -- --local
npm run dev                                         # http://localhost:8787
```

## 4. Deploy

```bash
npm run migrate
npm run deploy
```

Your site is live at `https://kerala-venues.<your-subdomain>.workers.dev`. To use your own domain, add a Custom Domain
under Workers & Pages → kerala-venues → Settings → Domains & Routes.

**Automatic deploys (GitHub Actions):** add repository secrets `CLOUDFLARE_API_TOKEN` (permissions: Workers Scripts edit,
D1 edit) and `CLOUDFLARE_ACCOUNT_ID`, and a variable `WORKER_HOST` (for example `kerala-venues.<subdomain>.workers.dev`).
Pushing to `main` then runs tests, applies migrations and deploys. `SITE_SECRET` is set once with `wrangler secret put`, not in CI.

## Notes

- **Chat:** each venue has its own room; the Lounge (room 0) is shared by everyone. Browsers ping every 30 s (answered by the
  runtime without waking the room) and reconnect on their own after a drop, with a back-off up to 30 s.
- **Places from Ola Maps:** the list adds nearby places from Ola Maps Text Search (marked "From Ola Maps"). Opening one saves it
  to D1 (`source = 'ola'`, keyed by Ola place id) so it gets a page, chat and reviews.
- **Ola Maps:** free monthly allowance on prepaid credits, so it cannot bill a card. Each page view loads the style and tiles once.

- **Rate limits:** the chat rate limit is per room in memory, so it resets if a room sleeps. For a hard limit on API calls, add a
  Cloudflare Rate Limiting rule on `/api/*` in the dashboard.
- **Privacy:** check-ins store only a timestamp, never coordinates. Guest accounts have no email or password.
- **Before going public:** confirm the legal drinking age and any alcohol-listing rules with a local lawyer. Add a privacy
  policy and delete-my-data route (India DPDP Act 2023). Add Google/Apple sign-in before heavy promotion.
- **Costs:** Workers, D1 and Durable Objects have free allowances on the Cloudflare free plan, but limits change, so check the pricing
  page before launch. Google Places bills per request.
