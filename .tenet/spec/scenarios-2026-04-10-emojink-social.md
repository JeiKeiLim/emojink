# Scenarios & Anti-Scenarios — Emojink v2 Social Iteration

Date: 2026-04-10

## Success Scenarios (what must work)

### S1. Copy link, everywhere
**Given** a user on the landing success screen with a freshly created link 🐙🎨
**When** they click the "Copy" button
**Then** `localhost:8080/🐙🎨` is written to the clipboard, a "Copied!" toast appears for 1.5s, and the button briefly changes color.
**And** the same behavior works on My Links rows, Trending rows, the Share Card modal, and `/p/🐙🎨`.

### S2. Rich link preview in a chat app
**Given** a user shares `https://localhost:8080/🐙🎨` in a Slack channel
**When** Slack's unfurler fetches the URL
**Then** Slack's bot receives HTML with `og:title`, `og:description`, `og:image` (pointing to `/api/share/{id}/card.png`), and `twitter:card=summary_large_image`
**And** the preview shows a pretty card with the emoji, destination title, and click count.
**And** the same card unfurls correctly in Discord, X, iMessage, and Facebook.

### S3. Interstitial reaction page
**Given** a human visits `https://localhost:8080/🐙🎨`
**When** the page loads
**Then** an HTML interstitial renders in < 800ms showing the emoji, destination title, click count, creator, reaction buttons, and a 1.5s countdown
**And** after 1.5s, JavaScript redirects to the original URL via `window.location.replace()`
**And** a click_event row is inserted async (no redirect blocking)

### S4. React on interstitial
**Given** a visitor on the interstitial page
**When** they tap the 🔥 reaction button
**Then** the count next to 🔥 increments from 42 to 43 immediately (optimistic)
**And** a POST to `/api/links/{id}/reactions` with body `{"emoji": "🔥"}` persists the reaction (unique on link_id + emoji + ip_hash)
**And** if they tap 🔥 again in the same session, the button is a no-op (dedupe hit, 200 returned)

### S5. Claim a username
**Given** an authed user with `username IS NULL`
**When** they submit `pizzafan` to `POST /api/profiles/me/username`
**Then** the username is persisted, the response returns 200, and `/@pizzafan` now loads their public profile
**And** submitting `pizzafan` from a second account returns 409 Conflict

### S6. Public profile page
**Given** a user with username `pizzafan`, `is_public: true`, 47 links, 6 earned badges
**When** anyone visits `/@pizzafan`
**Then** the page renders avatar emoji, display name, bio, 4 stat boxes (links, clicks, reactions, badges), the badge grid with earned + locked badges, and a list of public links
**And** visiting `/@pizzafan` while `is_public: false` returns a 404-style "profile is private" page

### S7. Re-roll during creation
**Given** an authed user pastes `https://arxiv.org/abs/2404.01234`
**When** they click "Make it emoji"
**Then** the backend generates a candidate `🐙🎨`, stores it in Redis as `candidate:{uuid}`, and returns `{ candidate_id, emoji_code: "🐙🎨", rerolls_remaining: 3 }`
**And** when the user clicks "Re-roll (3 left)", the backend generates `🌮🦄`, decrements remaining to 2, and returns the new candidate
**And** after 3 re-rolls, the button becomes disabled and the frontend shows "no re-rolls left"
**And** clicking "Confirm" persists the final emoji to the `links` table, deletes the Redis candidate, and (if 3 rerolls used) awards the "Re-roll Junkie" badge

### S8. Badge earned and displayed
**Given** a user with a link that just crossed 100 clicks
**When** the hourly badge evaluator runs, OR the user visits their own profile
**Then** a new row in `user_badges` is inserted for `century-club`
**And** on next page load, a celebration toast announces "Badge unlocked: Century Club 💯"
**And** the badge appears in the badge grid on their profile

### S9. Download animated share card
**Given** a user on the landing success screen
**When** they click "Download animated"
**Then** a modal opens showing a live Canvas animation preview (emoji jiggling + confetti)
**And** clicking "Download" records 3 seconds via `MediaRecorder` and triggers a `.webm` download
**And** if `MediaRecorder` is unsupported, the button falls back to downloading the static PNG

### S10. Trending row click + copy
**Given** a user on `/trending` with 10 trending rows
**When** they click row #3 (`🍕🎮`)
**Then** they navigate to `/p/🍕🎮`
**And** when they instead click the copy button inside row #3, the short URL is copied and no navigation occurs

### S11. Legacy link renders interstitial gracefully
**Given** a v1 link created before v2 deployment, with `destination_title IS NULL`
**When** someone visits `/{emoji_code}`
**Then** the interstitial renders with `destination_title` falling back to hostname + path from `original_url`
**And** the destination metadata fetcher is kicked off in the background to populate the title for next time

### S12. Pre-v2 users get profile backfilled
**Given** 5 users exist in `users` table from v1
**When** the Alembic migration runs
**Then** 5 rows are inserted into `user_profile` with `user_id` set and everything else NULL/default (`is_public=true`, `avatar_emoji='🎉'`, etc.)
**And** those users can log in and see the username claim modal on first login

## Anti-Scenarios (explicit failure shapes — must NOT happen)

### A1. XSS via bio
**Scenario**: A user sets their bio to `<script>alert('xss')</script>I love pizza`.
**Must NOT**: Execute the script when anyone visits their profile.
**Protection**: All user-generated text (bio, display_name, destination_title, username) is escaped via Jinja2 autoescape on interstitial and React automatic JSX escaping on the SPA.

### A2. Username race creates duplicates
**Scenario**: Two users simultaneously submit `pizzafan` to claim.
**Must NOT**: Both succeed.
**Protection**: DB `UNIQUE` constraint on `user_profile.username`. One request wins with a 200, the other loses with a 409.

### A3. Re-roll bypass
**Scenario**: A frontend dev tool user manually POSTs `/api/links/candidate/{id}/reroll` a 4th time.
**Must NOT**: Get a new emoji.
**Protection**: The candidate stored in Redis has a server-side `reroll_count`. The endpoint checks `reroll_count >= 3` and returns 400.

### A4. Reaction flood
**Scenario**: A bot POSTs 10,000 reactions in a minute from one IP.
**Must NOT**: Inflate the count.
**Protection**: (a) Redis rate limit `ratelimit:reaction:{ip}` 60/hr, 429 after. (b) DB unique constraint `(link_id, emoji, ip_hash)` makes duplicate inserts a no-op.

### A5. Badge cheese via client state
**Scenario**: A user edits their localStorage to show all badges.
**Must NOT**: Persist on next page load.
**Protection**: Badges come from `GET /api/users/{id}/badges` which reads from DB. Client state is display-only.

### A6. Destination fetch SSRF
**Scenario**: A user creates a link pointing to `http://localhost:8000/api/profiles/me` hoping the backend fetches it and leaks the authed response.
**Must NOT**: Fetch internal URLs.
**Protection**: Destination fetcher uses a blocklist — refuses `localhost`, `127.0.0.0/8`, `10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`, `169.254.0.0/16` (link-local), and any non-HTTP(S) scheme. Resolves hostname via DNS and checks the resolved IP against the blocklist before fetching.

### A7. Destination fetch hang
**Scenario**: A user points a link at a URL that returns a 1GB response very slowly.
**Must NOT**: Hang the background task thread or eat memory.
**Protection**: `httpx.get(url, timeout=5s)`, stream response body, abort after 512KB, catch all exceptions in the background task.

### A8. Interstitial render regression
**Scenario**: The interstitial becomes slower than the v1 302 redirect by more than 1.5s (perceived).
**Must NOT**: Happen.
**Protection**: Cache the rendered HTML in Redis (60s TTL). Measure p99 in a Playwright e2e test.

### A9. /@pizzafan routed to backend emoji lookup
**Scenario**: Nginx treats `/@pizzafan` as an emoji code and routes to `/{emoji_code}` backend handler.
**Must NOT**: Happen.
**Protection**: Nginx config has an explicit `location ~ ^/@ { try_files ... /index.html; }` rule before the catchall.

### A10. PNG share card crashes on missing emoji font
**Scenario**: Pillow can't render the emoji because the font isn't loaded.
**Must NOT**: 500 — must fall back to text-only PNG.
**Protection**: Bundle `NotoColorEmoji.ttf` in `backend/app/static/fonts/`, try/except the emoji render step, fall back to text-only layout with placeholder emoji 🎉.

### A11. Pre-v2 link without destination_title breaks interstitial
**Scenario**: Rendering `/{emoji_code}` for a legacy link NULL-dereferences.
**Must NOT**: 500.
**Protection**: Template uses `{{ link.destination_title or link.original_url_host }}` with a Python helper to extract the hostname from the original URL.

### A12. v1 API callers broken by candidate flow
**Scenario**: A script calling `POST /api/links { url: "..." }` gets a 404 or unexpected response.
**Must NOT**: Happen.
**Protection**: The old `POST /api/links` is kept as an alias that internally creates a candidate + confirms immediately. Existing v1 e2e tests pass unchanged.
