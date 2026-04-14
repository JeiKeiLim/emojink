# Interview: Emojink Social Iteration (v2)

Date: 2026-04-10
Mode: Full (brownfield — iteration 2 on existing Emojink)
Rounds: 2
Feature slug: emojink-social

## Clarity Score
- Goal: 1.0 (weight 0.4)
- Constraints: 1.0 (weight 0.3)
- Success criteria: 0.9 (weight 0.3)
- **Total: 0.97 / 0.8 required** (self-estimated; will be validated independently)

## Round 1 — Scope and creative direction

### Questions Asked

1. What does "make the shortened URL socializable" mean to you?
   > Rich link previews (OG tags) + Interstitial reaction page + Public link page at /p/{emoji} + Downloadable share asset (all four selected)

2. What should the social profile page include?
   > Display name, bio, avatar + Public profile toggle + /@username + Default link settings (theme picker not selected)

3. Which "crazy and fun" ideas do you want in this iteration?
   > Emoji reactions + reaction counts + Badges & achievements + Re-roll the emoji + Animated share card (GIF/webp) — all four selected

4. How big should this iteration be?
   > Everything crazy (~20-30 jobs)

### Decisions Made (Round 1)
- Full social iteration is go. All four "fun" ideas included.
- Iteration 2 is a cohesive social experience layer on top of the existing Emojink shortener.
- No theme picker in this round (cut as a YAGNI-risk).

### Remaining Ambiguities
- How OG tags coexist with instant redirect behavior.
- Where the animated share card is generated (client vs server).
- Profile/username rules.
- Abuse guards for reactions and re-roll.

## Round 2 — Technical and edge case pinning

### Questions Asked

1. For rich link previews (OG tags) — how should /{emoji} behave?
   > Interstitial is the preview. Everyone (bots + humans) gets the interstitial HTML with OG tags, which auto-redirects after 1-2s.

2. Animated share card — where should it be generated?
   > Both — client for download, server for OG. Client generates the downloadable animated asset (Canvas/WebCodecs); backend generates a static PNG for OG meta.

3. Username/profile constraints (multi-select)
   > Selected: Usernames must be unique, Reserve system usernames.
   > NOT selected: Private by default, Username is optional.
   > Interpretation: Usernames are required for public profile, unique, lowercase/numbers/underscore, reserved names blocked. Existing users without usernames will be prompted to claim one on next login (skippable, but profile page unavailable until they do). Default profile visibility: public (user did not pick "private by default").

4. Reaction + rate-limiting edge cases (multi-select)
   > Selected: Badge progress is server-authoritative, Re-roll is server-side only (atomic, max 3).
   > NOT explicitly selected: per-IP dedupe, reaction rate limit.
   > Interpretation: We still apply sensible abuse-guard defaults — one reaction per (ip_hash, link_id, reaction_emoji) enforced by DB unique index, and reuse existing 300/min/IP redirect rate limit bucket for the reaction POST endpoint. These are baseline hygiene, not feature additions.

### Decisions Made (Round 2)
- **OG strategy**: Interstitial page replaces the current instant 302. `/{emoji}` now renders a lightweight HTML page (~300ms), shows emoji art + destination host + reaction buttons + 1.5s countdown, then JS-redirects. Crawlers see full OG meta (og:title, og:description, og:image, twitter:card). Cache hit on this page still uses Redis.
- **Share card download**: Client-side using canvas + MediaRecorder (webm) with a gif.js fallback. Static PNG generated on-demand via Pillow for OG image, cached in Redis with 24h TTL.
- **Profile model**: Separate `user_profile` table (1:1 with users) holding: username (unique, nullable until claimed), display_name, bio, avatar_emoji, is_public (default true), default_expiration, default_emoji_length.
- **Public profile URL**: `/@{username}` route proxied by nginx to frontend SPA, which calls `/api/profiles/{username}` to load.
- **Badges**: Computed nightly by a background job AND on-demand when a user visits their profile. Badge evaluation is pure function of users/links/click_events state.
- **Re-roll**: Atomic `UPDATE links SET emoji_code = :new WHERE id = :id AND reroll_count < 3 RETURNING *` + Redis cache invalidation of old code. Max 3 tracked on the link row.

### Remaining Ambiguities
- Specific badge set list (I'll propose in spec). Example: First Link, Century Club (100 clicks), Viral (1k clicks), Collector (50 links), Re-roll Junkie (maxed re-rolls on any link), Reaction Magnet (50 reactions on one link). User can prune in spec review.

## Summary

**Purpose**: Emojink iteration 2 — fix the copy-link bugs, make short URLs genuinely socializable with rich previews and an interstitial reaction page, add user profiles with public /@username pages, and sprinkle in fun (reactions, badges, re-roll, animated share cards). Goal: turn Emojink from a solo shortener into a small social network around emoji-shortened links.

**Tech stack additions**:
- Backend: Pillow (PNG gen), qrcode (share card QR), httpx + selectolax (destination title fetch)
- Frontend: gif.js or MediaRecorder API (animated share asset), QR renderer (qrcode.react)
- DB: 4 new tables (user_profile, reactions, badges, user_badges) + 3 new columns on links (reroll_count, destination_title, destination_og_image)

**Architecture changes**:
- `/{emoji}` route changes from 302 redirect to HTML interstitial (with OG meta)
- Redis now also caches rendered interstitial HTML and static share PNG
- New route surface: `/@{username}`, `/p/{emoji}`, `/profile/settings`, `/api/profiles/*`, `/api/links/{id}/reactions`, `/api/links/{id}/rerolls`, `/api/users/{id}/badges`

**Success criteria**:
1. Copy link button works on landing, My Links, Trending, and Share Card — all surfaces.
2. Sharing an `/{emoji}` URL in Slack/Discord/X renders a rich preview card with the emoji, destination title, and click count.
3. Visiting `/{emoji}` shows a 1.5s interstitial with reaction buttons before redirecting.
4. Trending rows are fully clickable (navigate to /p/{emoji}) with a separate copy button.
5. Users can claim a username and visit `/@username` to see the public profile.
6. Users can re-roll the emoji on a link up to 3 times; the UI shows remaining re-rolls.
7. Users can download a share card image (static or animated webm/gif) from the link success page.
8. Users earn badges for click/link/reaction milestones; badges show on profile.
9. Reactions on the interstitial aggregate on trending ("most reacted this week").
10. Profile settings let users edit display name, bio, avatar emoji, public toggle, and default link settings.

**Anti-scenarios**:
- Interstitial adds more than 2s delay to redirect.
- Slack/Discord previews show broken or missing OG image.
- Username claim race creates duplicates.
- Re-roll count bypassed via frontend state manipulation.
- Reaction counts inflatable by bot flooding.
- Badges awarded incorrectly due to client-side state trust.
- Existing users get locked out because their profile is missing.
