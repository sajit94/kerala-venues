[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/sajit94/kerala-venues)

## Setup after deploy

In **Workers & Pages → kerala-venues → Settings → Variables and Secrets**, set both `SITE_SECRET` and `GOOGLE_MAPS_BROWSER_KEY` as secrets. You can also set the Maps key with `npx wrangler secret put GOOGLE_MAPS_BROWSER_KEY`. Then run the database migration once:

```bash
npx wrangler d1 migrations apply kerala-venues --remote
```

# Kerala Venues: site on Cloudflare

Travel guide for bars, pubs, kallu shaaps, BEVCO / Premium BEVCO outlets and cafes in Kerala.
Each venue has ratings, hours, a live chat room and check-in "stamps". Information only: no sales.

**Stack:** Cloudflare Worker (API) + static assets (`public/`) + D1 (SQLite database) +
Durable Objects (one live chat room per venue) + Google Maps JavaScript API (map) + Google Places (New) (ratings and hours).

## 1. One-time setup

```bash
npm install
npx wrangler login
```

For local development, copy `.dev.vars.example` to `.dev.vars` and set a long random `SITE_SECRET`.

```bash
npx wrangler secret put SITE_SECRET            # optional for deployments managed outside the dashboard
```

Google keys (create them in Google Cloud Console, with billing and a budget alert on):

- **Maps JavaScript API browser key:** enable "Maps JavaScript API", restrict it by HTTP referrer to your domain
  (for example `https://your-domain/*` and `https://kerala-venues.<subdomain>.workers.dev/*`). Set it as the
  `GOOGLE_MAPS_BROWSER_KEY` secret in the Cloudflare dashboard.
- **Places API (New) server key:** enable "Places API (New)", restrict it to that API. Used only by the ingest script on your computer.

## 2. Database

```bash
npm run migrate:local && npm run seed:sample -- --local    # local dev database
npm run migrate && npm run seed:sample                     # production (14 placeholder venues)
```

Load real venues from OpenStreetMap (free, no key):

```bash
npm run ingest:osm                  # or: npm run ingest:osm -- --file kerala.json
```

Add Google ratings, hours and place IDs (run monthly; Google allows caching most fields for 30 days):

```bash
GOOGLE_API_KEY=your-places-key npm run ingest:google -- --limit 200
```

Never store Google reviews or photos. The script keeps only rating, count, hours and place ID.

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

- **Rate limits:** the chat rate limit is per room in memory, so it resets if a room sleeps. For a hard limit on API calls, add a
  Cloudflare Rate Limiting rule on `/api/*` in the dashboard.
- **Privacy:** check-ins store only a timestamp, never coordinates. Guest accounts have no email or password.
- **Before going public:** confirm the legal drinking age and any alcohol-listing rules with a local lawyer. Add a privacy
  policy and delete-my-data route (India DPDP Act 2023). Add Google/Apple sign-in before heavy promotion.
- **Costs:** Workers, D1 and Durable Objects have free allowances on the Cloudflare free plan, but limits change, so check the pricing
  page before launch. Google Maps and Places bill per request.
