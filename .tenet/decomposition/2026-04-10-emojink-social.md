# Decomposition: Emojink v2 — Social Iteration DAG

Date: 2026-04-10
Feature slug: emojink-social
Spec: `.tenet/spec/2026-04-10-emojink-social.md`
Scenarios: `.tenet/spec/scenarios-2026-04-10-emojink-social.md`
Acceptance tests: `tests/acceptance/emojink-v2-backend.spec.ts`, `tests/acceptance/emojink-v2-frontend.spec.ts`

## ASCII DAG

```
                     ┌──────────────────┐
                     │ job-1: migration │  (DB: new tables, columns, seed badges)
                     └────────┬─────────┘
                              │
       ┌──────────────────────┼──────────────────────┬──────────────────┐
       │                      │                      │                  │
┌──────▼──────┐        ┌──────▼───────┐        ┌─────▼──────┐     ┌─────▼──────┐
│ job-2:      │        │ job-3:       │        │ job-4:     │     │ job-5:     │
│ profiles    │        │ reactions    │        │ badges     │     │ candidate  │
│ API + model │        │ API + model │        │ API +      │     │ + reroll   │
│             │        │             │        │ evaluator │     │ + alias    │
└──────┬──────┘        └──────┬──────┘        └─────┬──────┘     └─────┬──────┘
       │                      │                      │                  │
       │                      │                      │                  │
       │                      │                      │           ┌──────▼──────┐
       │                      │                      │           │ job-6:      │
       │                      │                      │           │ destination │
       │                      │                      │           │ meta fetch  │
       │                      │                      │           └──────┬──────┘
       │                      │                      │                  │
       │                      │                      │           ┌──────▼──────┐
       │                      │                      │           │ job-7:      │
       │                      │                      │           │ interstitial│
       │                      │                      │           │ HTML route  │
       │                      │                      │           └──────┬──────┘
       │                      │                      │                  │
       │                      │                      │           ┌──────▼──────┐
       │                      │                      │           │ job-8:      │
       │                      │                      │           │ share card  │
       │                      │                      │           │ PNG renderer│
       │                      │                      │           └──────┬──────┘
       └──────────┬───────────┴──────────┬───────────┴──────────────────┘
                  │                      │
                  └──────────┬───────────┘
                             │
                   ┌─────────▼─────────┐
                   │ e2e-1: backend    │  (runs emojink-v2-backend.spec.ts)
                   │ integration test  │
                   └─────────┬─────────┘
                             │
      ┌──────────────────────┼──────────────────────┐
      │                      │                      │
┌─────▼──────┐        ┌──────▼───────┐        ┌─────▼──────┐
│ job-9:     │        │ job-10:      │        │ job-11:    │
│ CopyButton │        │ public link  │        │ reroll UI +│
│ + fix bug  │        │ page /p/{em} │        │ candidate  │
│ on existing│        │ + trending   │        │ creation   │
│ surfaces   │        │ clickable    │        │ flow update│
└─────┬──────┘        └──────┬──────┘        └─────┬──────┘
      │                      │                      │
      └──────────┬───────────┴──────────┬───────────┘
                 │                      │
         ┌───────▼───────┐      ┌───────▼──────┐
         │ job-12:       │      │ job-13:      │
         │ profile page  │      │ share card   │
         │ /@username +  │      │ modal +      │
         │ settings +    │      │ download PNG │
         │ username claim│      │ + animated   │
         └───────┬───────┘      └───────┬──────┘
                 │                      │
         ┌───────▼───────┐              │
         │ job-14:       │              │
         │ badge toast + │              │
         │ badge grid    │              │
         │ component     │              │
         └───────┬───────┘              │
                 │                      │
                 └──────────┬───────────┘
                            │
                   ┌────────▼────────┐
                   │ job-15:         │
                   │ nginx routing   │
                   │ /@* and /p/*    │
                   └────────┬────────┘
                            │
                   ┌────────▼────────┐
                   │ e2e-2: full E2E │  (runs both v2 spec files + v1 regression)
                   └─────────────────┘
```

## Interface Contracts

- **job-1 → all others**: DB schema is the source of truth. Any job writing to `user_profile`, `reactions`, `badges`, `user_badges`, or the new `links` columns depends on migration being applied first.
- **job-5 → job-11**: Candidate endpoints must be live before the frontend reroll UI is wired up.
- **job-6 → job-7**: Destination metadata must be populated (or gracefully NULL) before the interstitial can render it.
- **job-7 → e2e-1**: Interstitial HTML must be live for backend e2e tests to pass (they assert OG meta tags in the response).
- **job-8 → e2e-1**: Share card PNG endpoint must return valid PNG bytes for the PNG signature test.
- **e2e-1 → all frontend jobs**: Backend must be green before frontend jobs consume the APIs.
- **job-15 → e2e-2**: Nginx must route /@* and /p/* to the SPA before final e2e can succeed.

## Jobs

### job-1 — Alembic migration for social iteration
- **Type**: dev
- **Depends on**: (none)
- **Deliverables**:
  - `backend/alembic/versions/20260410_01_social_iteration.py` with:
    - CREATE TABLE `user_profile` (columns per spec §F8)
    - CREATE TABLE `reactions` (columns per spec §F10, UNIQUE on link_id + emoji + ip_hash)
    - CREATE TABLE `badges` + seed INSERT for all 10 badges from spec §F11
    - CREATE TABLE `user_badges`
    - ALTER TABLE `links` ADD COLUMN `destination_title`, `destination_og_image`
    - Data migration: INSERT INTO user_profile SELECT id, NULL, NULL, NULL, '🎉', TRUE, 'never', 2 FROM users
  - Downgrade function that cleanly removes all of the above
- **Verification**: `alembic upgrade head` runs without error against a clean DB, `alembic downgrade -1` reverses it. `pytest backend/tests/test_migration_v2.py` passes.

### job-2 — User profile API + models
- **Type**: dev
- **Depends on**: job-1
- **Deliverables**:
  - `backend/app/models/user_profile.py` (SQLAlchemy model)
  - `backend/app/schemas/profile.py` (Pydantic schemas)
  - `backend/app/routes/profiles.py` with:
    - GET /api/profiles/me (authed)
    - PATCH /api/profiles/me (authed)
    - POST /api/profiles/me/username (authed, rate-limited 3/day)
    - GET /api/profiles/{username} (public, 404 on private)
  - Username validation regex + reserved list in `backend/app/core/username.py`
  - Unit tests: `backend/tests/test_profiles.py` covering all endpoints + edge cases
- **Verification**: unit tests pass, manual curl against running backend

### job-3 — Reactions API + models
- **Type**: dev
- **Depends on**: job-1
- **Deliverables**:
  - `backend/app/models/reaction.py`
  - `backend/app/routes/reactions.py`:
    - POST /api/links/{link_id}/reactions (public, rate-limited 60/hr/IP, ip_hash dedupe, canonical emoji allowlist)
    - GET /api/links/{link_id}/reactions (public, returns dict of emoji → count)
  - `backend/app/core/ip_hash.py` (sha256 helper)
  - Unit tests: `backend/tests/test_reactions.py`
- **Verification**: unit tests pass. Reaction dedupe verified via duplicate POST returning idempotent 200.

### job-4 — Badge system (API + evaluator + hourly task)
- **Type**: dev
- **Depends on**: job-1
- **Deliverables**:
  - `backend/app/models/badge.py` + `user_badge.py`
  - `backend/app/services/badge_evaluator.py` — pure function `evaluate_badges(user_id, db) -> List[BadgeSlug]`
  - `backend/app/routes/badges.py`:
    - GET /api/users/{user_id}/badges (public)
  - `backend/app/core/background.py` — hourly asyncio task started on FastAPI startup that runs evaluator for all users
  - On-demand evaluation triggered from `/api/profiles/{username}` and `/api/users/{id}/badges`
  - Unit tests: `backend/tests/test_badges.py` covering each badge's criteria
- **Verification**: unit tests pass. Manual: create 1 link → GET badges → verify `first-link` in earned.

### job-5 — Candidate / reroll / confirm flow + legacy alias
- **Type**: dev
- **Depends on**: job-1
- **Deliverables**:
  - `backend/app/routes/links.py` updated with:
    - POST /api/links/candidate (authed, Redis-backed 10min TTL)
    - POST /api/links/candidate/{id}/reroll (authed, server-side max 3)
    - POST /api/links/candidate/{id}/confirm (authed, persists to DB)
    - POST /api/links (legacy alias — internally does candidate + confirm immediately, no reroll)
  - Redis key schema: `candidate:{uuid}` → JSON {user_id, url, emoji_code, reroll_count, expiration}
  - Confirm triggers destination metadata fetch (background task from job-6)
  - Confirm awards Re-roll Junkie badge if reroll_count === 3
  - Unit tests: `backend/tests/test_candidate_flow.py`
- **Verification**: unit tests pass. curl sequence: candidate → reroll x3 → confirm → verify link in DB.

### job-6 — Destination metadata fetcher with SSRF guard
- **Type**: dev
- **Depends on**: job-1
- **Deliverables**:
  - `backend/app/services/destination_fetcher.py`:
    - `async fetch_metadata(url: str) -> {title, og_image} | None`
    - SSRF guard: resolve DNS, reject if IP in blocklist (loopback, private ranges, link-local)
    - httpx async client, 5s timeout, 512KB stream cap, polite User-Agent
    - selectolax to parse <title> and og:image
    - Graceful fallback on any failure (returns None)
  - Integration: called as FastAPI BackgroundTask after candidate confirm
  - Unit tests: `backend/tests/test_destination_fetcher.py` — mocks httpx, verifies SSRF blocklist, timeout, size cap, HTML parsing
- **Verification**: unit tests pass. Integration: create link → wait 1s → check DB row has destination_title populated.

### job-7 — Interstitial HTML route (GET /{emoji_code})
- **Type**: dev
- **Depends on**: job-6
- **Deliverables**:
  - `backend/app/templates/interstitial.html` — Jinja2 template implementing Variant A chaos-party layout + info row per `.tenet/visuals/2026-04-10-01-mockup-interstitial.html`
  - Template inlines CSS and JS (no external requests)
  - Embeds OG meta: og:title, og:description, og:image (points to /api/share/{link_id}/card.png), twitter:card
  - JS auto-redirect via `window.location.replace()` after 1500ms
  - Respects prefers-reduced-motion (collapses countdown to 300ms, disables animation)
  - Reaction buttons POST to /api/links/{id}/reactions with optimistic UI
  - Backend route `GET /{emoji_code}` in `backend/app/routes/redirect.py` — renders template, caches HTML in Redis `interstitial:{emoji_code}` 60s TTL, fallback to hostname for legacy links
  - Click event still logged asynchronously
  - Jinja2 autoescape enabled (security)
- **Verification**: unit tests for template rendering, curl returns HTML with OG meta, browser loads page and redirects after 1.5s.

### job-8 — Server-rendered share card PNG
- **Type**: dev
- **Depends on**: job-6
- **Deliverables**:
  - `backend/app/services/share_card.py`:
    - `def render_png(link, width=1200, height=628) -> bytes` using Pillow
    - Gradient background, emoji hero, destination title (wrapped), QR code (qrcode lib), stats row
    - NotoColorEmoji.ttf bundled at `backend/app/static/fonts/NotoColorEmoji.ttf`
    - Try/except on emoji render, fallback to text-only PNG
  - `backend/app/routes/share.py`: GET /api/share/{link_id}/card.png — public, cached 24h in Redis `sharecard:{link_id}`
  - Add Pillow, qrcode to `backend/requirements.txt`
  - Unit tests: `backend/tests/test_share_card.py` — PNG signature check, rendering determinism, cache hit behavior
- **Verification**: curl endpoint returns PNG, file opens in image viewer, size ≥ 10KB.

### e2e-1 — Backend integration test checkpoint
- **Type**: integration_test
- **Depends on**: job-2, job-3, job-4, job-5, job-6, job-7, job-8
- **Prompt**: Start the backend stack via `docker-compose up -d`, run `npx playwright test tests/acceptance/emojink-v2-backend.spec.ts`, report which tests pass and fail. Also run the v1 acceptance tests (`tests/acceptance/emojink.spec.ts`) to verify no regression. Do NOT fix failures — only report.

### job-9 — Shared CopyButton + fix copy bug on existing surfaces
- **Type**: dev
- **Depends on**: e2e-1
- **Deliverables**:
  - `frontend/src/components/CopyButton.tsx` — reusable component, uses navigator.clipboard.writeText, shows "Copied!" toast via context, falls back to execCommand for older browsers
  - Fix LandingPage success screen copy button (currently broken)
  - Add CopyButton to MyLinksPage rows
  - Add CopyButton to TrendingPage rows (with event.stopPropagation)
  - vitest unit test for CopyButton with clipboard spy
- **Verification**: vitest passes, manual clicks copy the URL on all three surfaces.

### job-10 — Public link page + trending clickable
- **Type**: dev
- **Depends on**: e2e-1
- **Deliverables**:
  - Backend: `GET /api/links/{emoji_code}/public` — returns public-safe link detail (no creator email, no IPs)
  - Frontend: `frontend/src/pages/PublicLinkPage.tsx` at route `/p/:emoji`
  - Layout matches `.tenet/visuals/2026-04-10-03-mockup-share-card.html` public page section
  - TrendingPage rows become `<Link to={/p/${emoji}}>` with copy button inside using stopPropagation
  - ReactionsStrip component (reads counts, allows tapping)
  - vitest unit tests for PublicLinkPage + TrendingPage row click behavior
- **Verification**: vitest passes, browser click trending row navigates to /p/{emoji}, copy button does NOT navigate.

### job-11 — Re-roll UI + candidate creation flow
- **Type**: dev
- **Depends on**: e2e-1
- **Deliverables**:
  - Update LandingPage link creation to use POST /api/links/candidate (not legacy /api/links)
  - Store candidate_id in component state
  - "Re-roll (N left)" button calls /reroll, updates emoji display
  - "Keep this one" / auto-confirm on copy/share calls /confirm
  - Re-roll button disabled when rerolls_remaining === 0
  - Re-roll button NOT shown anywhere except the immediate post-creation success screen
  - vitest unit tests for re-roll flow state machine
- **Verification**: vitest passes, manual UI test: create link → re-roll 3 times → button disappears → confirm → navigate to My Links → no re-roll button on that link anywhere.

### job-12 — Profile settings page + public /@username page + username claim modal
- **Type**: dev
- **Depends on**: e2e-1
- **Deliverables**:
  - `frontend/src/pages/ProfileSettingsPage.tsx` at `/profile/settings` (authed)
  - Form for display_name, bio, avatar_emoji picker, username input + availability check, is_public toggle, default_expiration, default_emoji_length
  - `frontend/src/pages/PublicProfilePage.tsx` at `/@:username`
  - Shows avatar, username, display name, bio, stats row, badge grid (uses component from job-14), public links list
  - `frontend/src/components/UsernameClaimModal.tsx` — shown on login if username IS NULL, dismissible but reappears
  - React Router updates for new routes
  - vitest unit tests
- **Verification**: vitest passes, manual: claim username → visit /@username → see public profile.

### job-13 — Share card modal with downloads
- **Type**: dev
- **Depends on**: e2e-1
- **Deliverables**:
  - `frontend/src/components/ShareCardModal.tsx` — modal triggered from landing success screen and public link page
  - Preview embeds `<img src="/api/share/{id}/card.png" />`
  - "Download PNG" button: fetch PNG and trigger download via blob + anchor
  - "Download animated" button: opens Canvas composer, records 3s via MediaRecorder API to webm, triggers download. Fallback to PNG if MediaRecorder unsupported (old Safari)
  - Canvas animation: emoji jiggling + confetti loop, matches Playful Pastel
  - vitest unit tests for button handlers (clipboard and download triggers)
- **Verification**: vitest passes, browser download works for both PNG and webm.

### job-14 — Badge celebration toast + badge grid component
- **Type**: dev
- **Depends on**: e2e-1
- **Deliverables**:
  - `frontend/src/components/BadgeGrid.tsx` — shows earned badges with tooltips, locked badges greyed out
  - `frontend/src/components/BadgeUnlockToast.tsx` — celebration toast shown when profile/me response includes newly_earned badge
  - Integration: wire into AuthContext so toast fires on any authed API response that includes newly_earned
  - BadgeGrid used in PublicProfilePage (job-12)
  - vitest unit tests
- **Verification**: vitest passes, manual: create first link → refresh profile → see "First Link" badge toast + in grid.

### job-15 — Nginx routing for /@username and /p/{emoji}
- **Type**: dev
- **Depends on**: job-12, job-10
- **Deliverables**:
  - `nginx/nginx.conf` updated with location rules for `/@*` and `/p/*` that serve the React SPA (try_files + /index.html fallback)
  - These rules MUST come BEFORE the existing /{emoji} catchall
  - Rebuild nginx container via docker-compose build
- **Verification**: curl /@foo returns SPA index.html (200), curl /p/🐙🎨 returns SPA index.html, curl /🐙🎨 still returns interstitial HTML from backend.

### e2e-2 — Full E2E integration test (final)
- **Type**: integration_test
- **Depends on**: job-9, job-10, job-11, job-12, job-13, job-14, job-15
- **Prompt**: Run `docker-compose up -d --build` to pick up nginx + backend + frontend changes. Run the full acceptance test suite: `npx playwright test tests/acceptance/` (both v1 emojink.spec.ts and both v2 files). Report which tests pass and fail. Do NOT fix failures — only report. If regressions in v1 tests, flag them explicitly.

## Summary
- **Dev jobs**: 15
- **Integration test checkpoints**: 2
- **Total**: 17 jobs
- **Parallelizable**: job-2, job-3, job-4, job-5 can all run in parallel after job-1. job-9/10/11/12/13/14 can mostly run in parallel after e2e-1 (frontend jobs don't conflict on different surfaces, though job-14 uses components from job-12).
- **Critical path**: job-1 → job-5 → job-6 → job-7 → job-8 → e2e-1 → job-12 → job-14 → job-15 → e2e-2
