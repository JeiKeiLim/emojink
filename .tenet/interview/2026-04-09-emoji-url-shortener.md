# Interview: Emoji URL Shortener

Date: 2026-04-09
Mode: Full
Rounds: 1

## Clarity Score
- Goal: [pending validation]
- Constraints: [pending validation]
- Success criteria: [pending validation]
- **Total: [pending validation] / 0.8 required**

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

## Summary
Build a public-facing emoji URL shortener ("Emojink" or similar) that turns any URL into a fun emoji-based short link. Users sign up with email/password, paste a URL, and get an auto-generated emoji code (2-5 emojis). The service features confetti animations, sound effects, shareable visual cards, and a trending leaderboard. Analytics include click counts, timelines, referrer/device info, and geographic heatmaps. Links can expire on preset durations. Tech stack: FastAPI + React/TS + Redis + PostgreSQL, all in Docker Compose, served at localhost:8080.
