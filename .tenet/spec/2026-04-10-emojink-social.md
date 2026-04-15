# Spec: Emojink v2 — Social Iteration

Date: 2026-04-10
Feature slug: emojink-social
Previous spec: `.tenet/spec/2026-04-09-emoji-url-shortener.md` (v1, still current for unchanged surfaces)
Design system: `.tenet/DESIGN.md` (Playful Pastel, unchanged)
Visuals:
- `.tenet/visuals/2026-04-10-00-architecture-v2.html`
- `.tenet/visuals/2026-04-10-01-mockup-interstitial.html` (Variant A + info row selected)
- `.tenet/visuals/2026-04-10-02-mockup-profile.html`
- `.tenet/visuals/2026-04-10-03-mockup-share-card.html`
- `.tenet/visuals/2026-04-10-04-prototype-v2-flow.html`

## Purpose
Turn Emojink from a solo shortener into a small social network around emoji-shortened links. Fix the copy-link bug, make short URLs genuinely socializable (rich previews + interstitial reaction page + downloadable share asset), add user profiles with public `/@username` pages, and introduce engagement mechanics (reactions, badges, re-roll during creation).

## Tech Stack Additions (on top of v1)
- **Backend**: Pillow (PNG generation), qrcode (QR embedding), httpx (already in stack — destination title fetching), selectolax (fast HTML title extraction). All loaded via `backend/requirements.txt`.
- **Frontend**: qrcode.react (QR display), gif.js OR browser-native MediaRecorder+WebM (animated share card). Canvas 2D API for the share card composition.
- **Database**: 4 new tables + 2 new columns on `links`. Migration added via Alembic.

## Feature List (numbered for DAG reference)

### F1. Fix "copy link" bug across all surfaces
The v1 copy button is broken. Fix it everywhere:
- Landing page success state (the screen after creating a link)
- My Links page — add a copy button to each row
- Trending page — add a copy button to each row
- Share card share options modal
- Public link page `/p/{emoji}` (new)
- Profile page link list (new)

Implementation: single reusable `<CopyButton url={...} />` component. Uses `navigator.clipboard.writeText()` with graceful fallback. Shows a toast on success. Covered by a vitest test that spies on `navigator.clipboard.writeText`.

### F2. Trending rows clickable + copy
Each trending row becomes a clickable `<Link>` navigating to `/p/{emoji}`. The copy button lives inside the row but uses `event.stopPropagation()` so clicking it doesn't navigate.

### F3. Interstitial reaction page (replaces `/{emoji}` 302)
The backend now serves an HTML page at `GET /{emoji}` instead of a 302 redirect. The page:
- Shows the emoji, destination title, destination host, click count, reaction count, creator username (Variant A chaos-party layout + info row — floating confetti BG, bouncing emoji hero, stats row)
- Embeds OG meta tags (og:title, og:description, og:image, twitter:card=summary_large_image)
- Has 4-5 reaction buttons (🔥 😍 🤯 💯 🎯)
- Auto-redirects via JS `window.location.replace()` after **1.5s** (configurable constant)
- Has a "skip →" link for immediate redirect
- Respects `prefers-reduced-motion` → no animation, 0.3s countdown
- Click event is still logged asynchronously (preserving v1 analytics)
- Page is cacheable by Redis: key `interstitial:{emoji_code}` → rendered HTML, 60s TTL, invalidated on destination_title/og_image update

Jinja2 is used for HTML template rendering. Static assets (CSS, any JS) are inlined into the page for zero extra requests.

**Security**: Destination title and creator username are HTML-escaped via Jinja2 autoescape. No user-generated HTML ever reaches the interstitial.

### F4. Destination metadata fetching
When a link is created (or on first interstitial render for legacy links), the backend fetches the destination URL in a background task:
- `httpx.get(url, timeout=5s, follow_redirects=True, max_redirects=5)` with a polite User-Agent: `Emojink/2.0 (+https://<PUBLIC_HOST>)`
- Parse HTML with `selectolax` to extract `<title>` and `og:image`
- Store in `links.destination_title` (max 200 chars, HTML-escaped at render time) and `links.destination_og_image` (URL)
- On fetch failure (timeout, 404, non-HTML): fallback to hostname + path as title, no og_image. Never blocks link creation.
- Only HTTPS URLs are fetched. HTTP URLs skip the fetch.
- Fetched HTML is capped at 512KB to prevent abuse. Response body is streamed and aborted after the limit.

### F5. Server-rendered share card PNG (for OG image)
New endpoint: `GET /api/share/{link_id}/card.png`
- Uses Pillow to compose a 1200x628 PNG (optimal OG image dimensions)
- Layout matches `.tenet/visuals/2026-04-10-03-mockup-share-card.html`:
  - Gradient background (coral → orange → purple, matches Playful Pastel)
  - Emoji text rendered large (92px) top-left — Pillow has limited emoji support, use Noto Color Emoji font bundled at `backend/app/static/fonts/`
  - Destination title bottom-left (wrapped to 2 lines max)
  - QR code bottom-right (110x110px, generated via qrcode lib)
  - Stats line: "X clicks · Y reactions · @username"
- Cache in Redis: key `sharecard:{link_id}` → PNG bytes, 24h TTL
- Cache invalidated on link update (currently only reroll during creation, so practically write-once)
- Endpoint is publicly accessible (bots need it for og:image)

### F6. Client-side animated share card download
On the landing success screen + public link page:
- "Download PNG" button: fetches `/api/share/{id}/card.png` and triggers download
- "Download animated" button: client composes a Canvas animation (emoji jiggling + confetti loop) and records it via `MediaRecorder` API to a 3-second webm file. Fallback to static PNG if MediaRecorder unsupported.
- Canvas animation is visible in a modal preview before download

### F7. Public link page `/p/{emoji}`
New React route. Loads via `GET /api/links/{emoji_code}/public`:
- Shows emoji, short URL + copy, destination preview, creator row (avatar emoji + username + "shared X ago"), stats grid (clicks, reactions, trending rank, days live), reactions strip, "Visit Link" CTA
- No auth required — data returned is public-safe (no creator email, no IP addresses)
- If the link's owner has `is_public: false` on their profile, the creator attribution is hidden ("shared by an anonymous creator")

### F8. User profile system
New table `user_profile` (1:1 with users). Columns: `user_id UUID PK FK`, `username VARCHAR(20) UNIQUE NULL`, `display_name VARCHAR(60) NULL`, `bio TEXT NULL`, `avatar_emoji VARCHAR(10) DEFAULT '🎉'`, `is_public BOOLEAN NOT NULL DEFAULT TRUE`, `default_expiration VARCHAR(10) NOT NULL DEFAULT 'never'`, `default_emoji_length INT NOT NULL DEFAULT 2`, `created_at TIMESTAMP`, `updated_at TIMESTAMP`.

Existing users get an empty profile row on migration (backfill). Username is nullable until claimed.

**Validation**:
- `username`: regex `^[a-z0-9_]{3,20}$`, not in reserved list (`admin`, `api`, `p`, `login`, `signup`, `trending`, `about`, `dashboard`, `profile`, `share`, `me`, `root`, `www`, `help`, `support`, `terms`, `privacy`), unique across all users
- `display_name`: 1-60 chars, HTML-escaped at render
- `bio`: 0-280 chars, HTML-escaped, plain text only (no markdown)
- `avatar_emoji`: must be in the curated emoji set from v1
- `default_expiration`: one of `never | 1h | 24h | 7d | 30d`
- `default_emoji_length`: 2-5

**Endpoints**:
- `GET /api/profiles/me` — authed, returns own profile
- `PATCH /api/profiles/me` — authed, updates display_name, bio, avatar_emoji, is_public, default_expiration, default_emoji_length
- `POST /api/profiles/me/username` — authed, claims a username (one-time or rename). Enforces uniqueness via DB unique constraint. Rate-limited: 3 changes per user per day (Redis).
- `GET /api/profiles/{username}` — public, returns public profile + public links list + badge list. Returns 404 if profile is private or doesn't exist. Cached in Redis `profile:{username}` 60s TTL.

**Frontend routes**:
- `/@{username}` — public profile page (nginx rewrites to React SPA)
- `/profile/settings` — authed settings form

### F9. Username claim flow for existing users
On first login after v2 deploy, authed users with `username IS NULL` see a one-time modal asking them to claim a username. They can dismiss it ("maybe later") but the modal reappears on each login until they claim. Profile page is unavailable until username is set (settings page shows a nag).

### F10. Reactions on links
New table `reactions`: `id UUID PK`, `link_id UUID FK`, `emoji VARCHAR(10) NOT NULL`, `ip_hash VARCHAR(64) NOT NULL`, `created_at TIMESTAMP DEFAULT NOW()`, UNIQUE INDEX (`link_id`, `emoji`, `ip_hash`).

`ip_hash = sha256(ip_address + JWT_SECRET)` — deterministic but not reversible, privacy-preserving.

**Endpoints**:
- `POST /api/links/{link_id}/reactions` — body `{ "emoji": "🔥" }`. Public. Rate-limited: 60/hr/IP (Redis). On duplicate (same ip_hash + link + emoji), returns 200 idempotent no-op.
- `GET /api/links/{link_id}/reactions` — returns `{ "🔥": 42, "😍": 28, ... }`. Public.

Only the 5 canonical reaction emojis are accepted: 🔥 😍 🤯 💯 🎯. Any other emoji returns 400. This prevents reaction table bloat.

**Interstitial integration**: Reaction buttons on the interstitial POST to this endpoint on tap, optimistic UI update, rollback on error.

### F11. Badge system
New table `badges`: `id UUID PK`, `slug VARCHAR(40) UNIQUE`, `name VARCHAR(60)`, `description TEXT`, `icon_emoji VARCHAR(10)`, `criteria_type VARCHAR(20)` (`link_clicks_total`, `link_clicks_single`, `link_count`, `reaction_count_single`, `reroll_maxed`), `threshold INT`, `created_at`.

New table `user_badges`: `user_id UUID FK`, `badge_id UUID FK`, `earned_at TIMESTAMP`, PRIMARY KEY (`user_id`, `badge_id`).

**Seeded badge set** (migration seed data):
| Slug | Name | Icon | Criteria | Threshold |
|------|------|------|----------|-----------|
| first-link | First Link | 🎉 | link_count | 1 |
| century-club | Century Club | 💯 | link_clicks_single | 100 |
| viral | Viral | 🦠 | link_clicks_single | 1000 |
| mega-viral | Mega Viral | 🚀 | link_clicks_single | 10000 |
| collector | Collector | 📚 | link_count | 50 |
| hoarder | Hoarder | 🏰 | link_count | 500 |
| reaction-magnet | Reaction Magnet | 🧲 | reaction_count_single | 50 |
| crowd-pleaser | Crowd Pleaser | 🎪 | reaction_count_single | 500 |
| reroll-junkie | Re-roll Junkie | 🎲 | reroll_maxed | 1 |
| traffic-god | Traffic God | 🌊 | link_clicks_total | 100000 |

**Evaluation**:
- Server-authoritative pure function: given `{ user_id, links, click_counts, reaction_counts }`, returns a set of earned badge slugs.
- Triggered: (a) hourly via FastAPI-started asyncio task (simple `while True: await asyncio.sleep(3600)`), (b) on-demand when a user visits `/@{username}` or `/api/users/{id}/badges`.
- New badges emit a flag on the `GET /api/profiles/me` response so the frontend can show a celebration toast on next page load.
- Badges are never revoked — once earned, always earned.

**Endpoint**: `GET /api/users/{user_id}/badges` — returns earned badges + progress on locked badges (e.g., "Century Club: 67/100"). Public if the user's profile is public.

### F12. Re-roll during creation
The link creation flow becomes a two-step ephemeral candidate flow so users never persist a link they don't want:

- `POST /api/links/candidate` body `{ url, expiration? }` authed. Backend:
  1. Validates URL + rate limit
  2. Generates an emoji code (respects user's `default_emoji_length`)
  3. Stores `{ candidate_id, url, emoji_code, reroll_count: 0, user_id, expiration }` in Redis with 10-minute TTL (`candidate:{candidate_id}`)
  4. Returns `{ candidate_id, emoji_code, rerolls_remaining: 3 }`
- `POST /api/links/candidate/{candidate_id}/reroll` authed. Backend:
  1. Loads candidate from Redis (404 if expired or wrong user)
  2. If `reroll_count >= 3`: returns 400 "no re-rolls left"
  3. Generates a new emoji code, increments `reroll_count`, re-saves to Redis
  4. Returns new `{ candidate_id, emoji_code, rerolls_remaining: 3 - reroll_count }`
- `POST /api/links/candidate/{candidate_id}/confirm` authed. Backend:
  1. Loads candidate from Redis
  2. Persists to `links` table with the final emoji_code
  3. Deletes the candidate from Redis
  4. Kicks off destination metadata fetch (background task)
  5. If reroll_count === 3, awards "Re-roll Junkie" badge (emits earned badge flag)
  6. Returns the persisted link

**Key property**: Until confirm, the emoji code is NEVER written to the `links` table, so there's no way to leak a candidate that someone else navigates to. Candidates are keyed by a random UUIDv4.

The **old** `POST /api/links` endpoint is kept as a convenience alias: it internally calls `candidate` then `confirm` immediately (no re-rolls). This preserves the v1 API surface for any scripts calling it.

### F13. Reaction aggregation on trending
The existing `GET /api/trending` endpoint is extended to return reaction counts per link. Frontend trending rows show the top reaction emoji beside the click count (e.g., "2.3k · 🔥42"). Sorting remains click-count based.

## Non-Functional Requirements
- **Interstitial render time**: < 300ms p99 on cache hit, < 800ms on cache miss (destination metadata already available)
- **Share card PNG generation**: < 1.5s p99 cold, < 100ms cached
- **OG unfurl compatibility**: Slack, Discord, X (Twitter), iMessage, Facebook — verified via `opengraph.xyz` previewer during manual QA
- **Accessibility**:
  - Interstitial passes axe-core scan (no color contrast failures, all buttons keyboard-focusable, skip link is the first tab stop)
  - `prefers-reduced-motion` disables all animations (confetti, bouncing emoji, badge celebrations) and collapses interstitial countdown to 0.3s
  - Reaction buttons have `aria-label` (e.g., "React with fire emoji")
- **Privacy**: `ip_hash` is a one-way SHA-256 of IP + JWT_SECRET. Raw IP is never stored in reactions table. Retention matches v1 click_events (forever, manual purge only).

## API Contract Summary
Full list in architecture visual. Envelope remains `{"data": ..., "error": ...}`.

## Database Migrations
Single Alembic migration `20260410_01_social_iteration.py`:
1. CREATE TABLE user_profile
2. CREATE TABLE reactions
3. CREATE TABLE badges (then INSERT seed badges)
4. CREATE TABLE user_badges
5. ALTER TABLE links ADD COLUMN destination_title, destination_og_image
6. Backfill user_profile rows for existing users (user_id, everything else NULL/default)

## Success Criteria
1. Copy link button works on every surface (landing success, My Links row, Trending row, Share Card modal, public link page, profile links). Vitest tests verify via clipboard spy.
2. Pasting a `/{emoji}` URL into Slack/Discord shows a rich preview card with the emoji, destination title, and click count. Manually verified via opengraph.xyz previewer.
3. Visiting `/{emoji}` loads an HTML interstitial in under 800ms, shows reaction buttons, and auto-redirects after 1.5s.
4. Reactions work optimistically: tap increments instantly, persists to DB, survives page reload. Duplicate reactions (same IP, same emoji) are deduped by unique constraint.
5. A user can claim a username, visit `/@{username}`, and see their public profile with display name, bio, avatar, badges, and public links.
6. A user can re-roll the emoji during creation up to 3 times. After confirm, no further re-rolls are possible (no endpoint, no UI).
7. Users can download a share card as static PNG (server-generated) or animated webm (client-generated).
8. Trending rows are clickable (navigate to /p/{emoji}) AND have a working copy button that doesn't trigger navigation.
9. Badges are awarded correctly on hourly cron + on profile visit. A freshly registered user sees "First Link" badge after creating their first link (on next profile visit or next login).
10. Profile settings page lets users edit display_name, bio, avatar_emoji, public toggle, default expiration, default emoji length. Changes persist.
11. Public profiles with `is_public: false` return 404 on `/@{username}` and hide creator attribution on their public links.
12. Rate limiting: reaction POST 60/hr/IP, candidate creation reuses v1 50/hr/user limit, username changes 3/day/user.
13. All existing v1 acceptance tests still pass.

## Anti-Scenarios (explicit failure shapes)
- ❌ Interstitial adds more than 2s of perceived delay to redirect (violates "under 800ms render + 1.5s countdown" budget).
- ❌ Slack/Discord preview shows a broken image or missing title because the OG image PNG 500s.
- ❌ Username claim creates duplicates due to a race condition (must be DB-unique enforced, not app-level checked).
- ❌ Re-roll count bypassed via client state manipulation (must be enforced server-side on the candidate in Redis).
- ❌ Reaction counts inflatable by clearing cookies / bypassing ip_hash dedupe (must be IP-based, not cookie-based).
- ❌ Badges awarded based on client-reported counts (must read from DB, not request body).
- ❌ Existing users get locked out of the app because their `user_profile` row is missing (migration must backfill).
- ❌ A link created before v2 renders a broken interstitial because `destination_title` is NULL (must fall back to hostname gracefully).
- ❌ An XSS payload in `bio` or `display_name` executes on the profile page (must be HTML-escaped at render).
- ❌ Fetching a malicious destination URL hangs the background task thread (must have 5s timeout + 512KB response cap).
- ❌ The old `POST /api/links` API stops working (must remain as a convenience alias for scripts).
- ❌ Nginx routes `/@pizzafan` to backend as an emoji code lookup (must route `/@*` to frontend SPA first).

## Out of Scope for This Iteration
- Following users / feeds
- Link "mixtapes" (multi-link bundles)
- Burn-after-read links
- Easter egg sound effects
- Custom theme / color palette picker
- Link editing (destination URL change)
- Avatar image upload (we use emoji avatars only)
- Password reset (still out from v1)
- Email verification (still out from v1)
- OAuth social login (still out from v1)
