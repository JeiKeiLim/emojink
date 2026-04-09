# Interview: Emoji URL Shortener

Date: 2026-04-09
Mode: Full
Rounds: 2

## Clarity Score
- Goal: 1.0 (weight 0.4)
- Constraints: 1.0 (weight 0.3)
- Success criteria: 1.0 (weight 0.3)
- **Total: 1.0 / 0.8 required — PASSED**

## Round 1

### Questions Asked

1. **[Purpose]** What's the primary use case for this emoji URL shortener?
   > Public-facing service — open to anyone on the internet, potentially viral scale.

2. **[Scope]** What features are in scope for the initial build?
   > Emoji short codes (auto-generated), analytics dashboard, and link expiration. Custom emoji picker is out of scope.

3. **[User Experience]** How should users interact with the service?
   > Web UI (browser) — a fun, colorful web page where users paste a URL and get an emoji link back.

4. **[Technical Constraints]** What tech stack?
   > Backend: Python FastAPI. Frontend: React with TypeScript. Deployment: Docker Compose. Domain: localhost:8080.

5. **[Data]** What database?
   > Redis + PostgreSQL. Redis for fast redirect lookups and caching, PostgreSQL for persistent storage and analytics.

6. **[Security]** How should abuse prevention and authentication work?
   > User accounts (email + password) required to create links, plus IP-based rate limiting.

7. **[Integration]** Any external integrations?
   > Fully self-contained — everything runs within the Docker Compose stack.

8. **[Edge Cases]** How to handle emoji collisions and encoding?
   > Variable-length emoji codes with retry. Start with 2 emojis, auto-extend if collision occurs, up to 5 emojis max.

9. **[Purpose - Virality]** What makes this feel fun and shareable?
   > All of: fun animations + sounds (confetti, emoji rain, sound effects), shareable link cards (visual cards with emoji link + click count for social sharing), and leaderboard + trending (public most-clicked links, trending section on homepage).

10. **[Security - Auth]** What authentication method?
    > Email + password — traditional registration and login.

11. **[Scope - Expiration]** What link expiration options?
    > Preset durations: 1 hour, 24 hours, 7 days, 30 days, never expires.

12. **[Data - Analytics]** What analytics data points matter?
    > All of: basic clicks + timeline chart, referrer + device info, geographic data (country/region heatmap).

### Decisions Made
- Public-facing emoji URL shortener service
- FastAPI (Python) backend + React (TypeScript) frontend
- Redis + PostgreSQL dual-store architecture
- Docker Compose deployment on localhost:8080
- Auto-generated variable-length emoji codes (2-5 emojis, retry on collision)
- Email/password user accounts + IP rate limiting
- Fun viral UX: animations, sounds, shareable cards, leaderboards
- Analytics: clicks, timeline, referrers, devices, geography
- Preset link expiration durations
- Fully self-contained (no external APIs)

### Remaining Ambiguities
- Specific emoji set to use (full Unicode emoji vs curated subset for URL safety)
- Rate limit thresholds (exact numbers for links/hour, requests/minute)
- Analytics data retention policy
- Password requirements and reset flow details

## Round 2 (Gap Resolution)

### Questions Asked

13. **[Security - Rate Limits]** What rate limits should apply?
    > Generous: 50 links/hour per user, 300 redirects/min per IP.

14. **[Edge Cases - Emoji Set]** Which emoji set for generating short codes?
    > Curated safe set (~200 emojis) — hand-picked emoji that render consistently across platforms and are URL-safe (no skin tones, flags, or ZWJ sequences).

15. **[Data - Retention]** How long should analytics data be retained?
    > Forever — never delete analytics data.

16. **[Security - Password]** Password requirements and account recovery?
    > Simple: min 8 chars, no password reset flow (MVP simplicity).

17. **[Scope - Acceptance Criteria]** Confirm core acceptance criteria?
    > Confirmed 9 acceptance criteria:
    > 1. User can sign up with email/password (min 8 chars)
    > 2. User can paste a URL and receive a 2-5 emoji short link
    > 3. Anyone clicking the emoji link gets redirected to the original URL
    > 4. User can see click analytics with timeline, referrer, device, and geo data
    > 5. User can set preset expiration on links (1h, 24h, 7d, 30d, never)
    > 6. User experiences confetti/animations/sounds on link creation
    > 7. Homepage shows a public trending leaderboard of most-clicked links
    > 8. One-click copy-to-clipboard of the emoji link
    > 9. User dashboard to view, delete, and manage their own links

### Decisions Made (Round 2)
- Generous rate limits: 50 links/hour/user, 300 redirects/min/IP
- Curated emoji set (~200 URL-safe, cross-platform consistent emojis)
- Analytics data retained forever
- Simple password policy (min 8 chars), no reset flow
- 9 concrete acceptance criteria confirmed
- Added: copy-to-clipboard and link management dashboard

### Remaining Ambiguities
- None — all gaps resolved.

## Summary
Build a public-facing emoji URL shortener that turns any URL into a fun emoji-based short link. Users sign up with email/password (min 8 chars, no reset flow), paste a URL, and get an auto-generated emoji code (2-5 emojis from a curated ~200 URL-safe set, variable-length with retry on collision). The service features confetti animations, sound effects, shareable visual cards, and a trending leaderboard. Users can manage their links via a dashboard with one-click copy-to-clipboard. Analytics include click counts over time, referrer/device info, and geographic heatmaps — retained forever. Links can expire on preset durations (1h, 24h, 7d, 30d, never). Rate limits: 50 links/hour/user, 300 redirects/min/IP. Tech stack: FastAPI (Python) + React (TypeScript) + Redis + PostgreSQL, all self-contained in Docker Compose, served at localhost:8080.
