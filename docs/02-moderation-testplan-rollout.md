# Chat moderation
- Filter blocks: phone numbers, coordinates, map/live-location links, delivery/discount/promotion text, per-language blocklist (`BLOCKLIST` env; add Malayalam, Hindi, Tamil, Kannada terms).
- Rate limit: 5 messages per 10 s per user; Caddy and Fastify per-IP limits.
- 3 reports from distinct users in 24 h -> auto-mute 1 h, message hidden, item enters admin queue (`moderation_actions.admin_id = NULL`).
- Users can block others; blocked users' messages are filtered server side.
- Chat requires login, age confirmation and consent. Anonymous users browse only.
- Admins can remove messages, mute or ban users, and edit the pinned venue message.

# Check-in geofence
Client sends lat, lng, accuracy. Server rejects accuracy above 75 m, applies a 12 h cooldown per user and venue, and passes if `distance - accuracy <= 200 m`. Only the check-in time is stored, never coordinates. Badge is shown as "Visited".

# Test plan
- Accessibility: TalkBack and VoiceOver on all screens, 200% font scale, WCAG AA contrast, tap targets of 48 dp or more.
- Malayalam: render Noto Sans Malayalam on old Android versions, conjuncts, and mixed Malayalam/English; Manglish search ("kallu shaap").
- Offline: airplane mode shows cached nearby venues, queued check-ins fail gracefully, chat shows an offline state.
- Chat load: 2,000 concurrent sockets on the 2 OCPU VM, 20 messages per second, with k6 or Artillery; watch memory and event-loop lag.
- Security: JWT expiry, WS auth, SQL injection (bind variables only), upload type and size limits.
- Compliance: age gate flow, account deletion removes personal data, store listing age rating.
- Unit tests: `cd backend && npm test`.

# Rollout
- MVP: map, search, filters, venue detail, ratings and reviews, offline cache, admin verification.
- v2: chat rooms, check-in badge, moderation tools.
- v3: auto-translation in chat (OCI Language), trip planner, route-based search.
