# Decomposition: Emojink — Emoji URL Shortener

Date: 2026-04-09

## ASCII DAG

```
job-1: Project Scaffold + Docker Compose ──────────────────────┐
                                                                │
job-2: Database Models + Migrations ───────────────────────────┤
        (depends: job-1)                                        │
                                                                │
job-3: Auth System (register, login, JWT) ─────────────────────┤
        (depends: job-2)                                        │
                                                                │
job-4: Emoji Code Generator + Link CRUD API ───────────────────┤
        (depends: job-3)                                        │
                                                                │
job-5: Redirect Engine + Redis Caching ────────────────────────┤
        (depends: job-4)                                        │
                                                                │
e2e-1: Integration: Backend Core ──────────────────────────────┤
        (depends: job-3, job-4, job-5)                          │
                                                                │
job-6: Rate Limiting + Analytics Logging ──────────────────────┤
        (depends: e2e-1)                                        │
                                                                │
job-7: Analytics API Endpoints ────────────────────────────────┤
        (depends: job-6)                                        │
                                                                │
job-8: Trending + Public API ──────────────────────────────────┤
        (depends: job-6)                                        │
                                                                │
e2e-2: Integration: Full Backend ──────────────────────────────┤
        (depends: job-6, job-7, job-8)                          │
                                                                │
job-9: Frontend Scaffold + Auth Pages ─────────────────────────┤
        (depends: e2e-2)                                        │
                                                                │
job-10: Link Creation Page + Confetti ─────────────────────────┤
        (depends: job-9)                                        │
                                                                │
job-11: My Links Dashboard + Link Management ──────────────────┤
        (depends: job-9)                                        │
                                                                │
job-12: Analytics Dashboard Page ──────────────────────────────┤
        (depends: job-11)                                       │
                                                                │
job-13: Trending Page + Homepage ──────────────────────────────┤
        (depends: job-9)                                        │
                                                                │
job-14: Chaos Animations + Polish ─────────────────────────────┤
        (depends: job-10, job-11, job-12, job-13)               │
                                                                │
e2e-3: Integration: Full E2E ──────────────────────────────────┘
        (depends: job-14)
```

## Job Details

### job-1: Project Scaffold + Docker Compose
- **Type**: dev
- **Dependencies**: none
- **Deliverables**:
  - `docker-compose.yml` with nginx, backend, postgres, redis containers
  - `backend/` directory with FastAPI skeleton (main.py, requirements.txt, Dockerfile)
  - `frontend/` directory with React+TS+Vite scaffold (Dockerfile)
  - `nginx/nginx.conf` with routing rules for /api/*, /{emoji}, and static files
  - All services start with `docker compose up --build`
- **Verification**: `docker compose up --build` succeeds, nginx responds on port <PORT>, backend healthcheck at /api/health returns 200

### job-2: Database Models + Migrations
- **Type**: dev
- **Dependencies**: job-1
- **Deliverables**:
  - SQLAlchemy models for users, links, click_events
  - Alembic setup with initial migration
  - Database connection config from environment variables
- **Verification**: `alembic upgrade head` creates tables, models match spec schema

### job-3: Auth System
- **Type**: dev
- **Dependencies**: job-2
- **Deliverables**:
  - POST /api/auth/register — creates user with bcrypt-hashed password, returns JWT
  - POST /api/auth/login — verifies credentials, returns JWT
  - GET /api/auth/me — returns current user from JWT
  - JWT middleware/dependency for protected routes
- **Verification**: Can register, login, and access protected endpoint with token

### job-4: Emoji Code Generator + Link CRUD
- **Type**: dev
- **Dependencies**: job-3
- **Deliverables**:
  - Curated emoji set (~200 single-codepoint emoji) as a Python module
  - Emoji code generator: random selection, collision detection, variable-length retry (2→5)
  - POST /api/links — create short link (requires auth)
  - GET /api/links — list user's own links
  - DELETE /api/links/{id} — delete link (ownership check)
- **Verification**: Can create links, get unique emoji codes, list own links, delete links

### job-5: Redirect Engine + Redis Caching
- **Type**: dev
- **Dependencies**: job-4
- **Deliverables**:
  - GET /{emoji_code} — redirect to original URL
  - Redis cache-aside: check Redis first, fallback to PostgreSQL, populate cache
  - Redis TTL for links with expiration
  - Expired link handling: show "Link expired" response
  - Click count increment (sync in DB)
- **Verification**: Emoji URLs redirect correctly, Redis caching works, expired links don't redirect

### e2e-1: Integration — Backend Core
- **Type**: integration_test
- **Dependencies**: job-3, job-4, job-5
- **Prompt**: Start the Docker Compose stack. Run acceptance tests for auth, link creation, and redirect. Verify: register → login → create link → redirect works end-to-end. Report pass/fail.

### job-6: Rate Limiting + Analytics Logging
- **Type**: dev
- **Dependencies**: e2e-1
- **Deliverables**:
  - Redis-based rate limiting: 50 links/hr/user, 300 redirects/min/IP
  - 429 response with appropriate message when limit exceeded
  - Async click event logging via FastAPI BackgroundTasks
  - click_events records: timestamp, IP, user-agent, referrer
  - GeoIP country lookup (lightweight, no external API)
- **Verification**: Rate limits trigger at thresholds, click events are recorded with all fields

### job-7: Analytics API Endpoints
- **Type**: dev
- **Dependencies**: job-6
- **Deliverables**:
  - GET /api/links/{id}/analytics — returns click timeline, referrer breakdown, device breakdown, geo data
  - Ownership verification (only link owner can view analytics)
  - Aggregation queries for each analytics dimension
- **Verification**: Analytics endpoint returns correct aggregated data for a link with click events

### job-8: Trending + Public API
- **Type**: dev
- **Dependencies**: job-6
- **Deliverables**:
  - GET /api/trending — returns top links by click count (public, no auth)
  - Returns emoji code, click count, creation time (NOT the destination URL for privacy)
  - Ordered by click_count DESC, limit to top 20
- **Verification**: Trending endpoint returns ordered links without exposing destination URLs

### e2e-2: Integration — Full Backend
- **Type**: integration_test
- **Dependencies**: job-6, job-7, job-8
- **Prompt**: Start the Docker Compose stack. Run all backend acceptance tests: auth flow, link CRUD, redirect with caching, rate limiting, analytics endpoints, trending endpoint. Report pass/fail for each test.

### job-9: Frontend Scaffold + Auth Pages
- **Type**: dev
- **Dependencies**: e2e-2
- **Deliverables**:
  - React + TypeScript + Vite project in `frontend/`
  - Routing setup (React Router): /, /signup, /login, /dashboard, /my-links, /analytics/:id, /trending
  - Auth context/provider with JWT storage
  - Sign Up page matching approved design (Playful Pastel + chaos)
  - Login page matching approved design
  - Navbar with auth state awareness
  - MUST read `.tenet/DESIGN.md` before writing any CSS
- **Verification**: Can navigate to signup/login pages, forms render correctly, API integration works

### job-10: Link Creation Page + Confetti
- **Type**: dev
- **Dependencies**: job-9
- **Deliverables**:
  - URL input with fun placeholder text and wiggle animation
  - Expiration preset chips (1h, 24h, 7d, 30d, Forever)
  - "Make Magic" button that calls POST /api/links
  - Result card with large emoji display, full URL, copy-to-clipboard button
  - Canvas-based confetti explosion on link creation
  - Emoji rain background animation
  - Follow DESIGN.md for all styling
- **Verification**: Can create a link, see confetti, copy to clipboard, emoji rain animates

### job-11: My Links Dashboard
- **Type**: dev
- **Dependencies**: job-9
- **Deliverables**:
  - List view of user's links (emoji, original URL, click count, date, expiration)
  - Delete button with confirmation
  - Click on link navigates to analytics page
  - Hover animations per DESIGN.md (slide, tilt)
- **Verification**: Can see all user links, delete a link, navigate to analytics

### job-12: Analytics Dashboard Page
- **Type**: dev
- **Dependencies**: job-11
- **Deliverables**:
  - Stat cards: total clicks, today's clicks, country count
  - Clicks-over-time bar chart (last 7 days)
  - Referrer breakdown with horizontal bars
  - Device breakdown with horizontal bars
  - Geographic data display
  - All styled per DESIGN.md
- **Verification**: Analytics page loads with real data from API, charts render correctly

### job-13: Trending Page + Homepage
- **Type**: dev
- **Dependencies**: job-9
- **Deliverables**:
  - Landing page for unauthenticated users (hero section, CTA)
  - Trending section with ranked cards (emoji, click count, time)
  - Public trending page at /trending
  - Fun facts / rotating messages
  - Follow DESIGN.md styling
- **Verification**: Homepage renders with trending data, CTA leads to signup

### job-14: Chaos Animations + Polish
- **Type**: dev
- **Dependencies**: job-10, job-11, job-12, job-13
- **Deliverables**:
  - ADHD-level chaos: bouncing elements, random rotations on hover, color cycling
  - Sound effects toggle (optional audio on link creation, milestones)
  - Shareable link card (screenshot-friendly visual card component)
  - Micro-interactions on all buttons (squish), inputs (wiggle), cards (tilt)
  - prefers-reduced-motion media query support
  - Final visual polish across all pages
- **Verification**: All animations work, reduced-motion respected, pages feel cohesive and chaotic

### e2e-3: Final E2E Integration
- **Type**: integration_test
- **Dependencies**: job-14
- **Prompt**: Start the full Docker Compose stack. Run ALL acceptance tests end-to-end: signup → login → create link → copy to clipboard → redirect works → view analytics → view my links → delete link → trending shows data → rate limiting works → expired links handled → link expired page shows. Verify all 9 success criteria from spec. Report comprehensive pass/fail.

## Interface Contracts

### Backend → Frontend API Contract
- All responses: `Content-Type: application/json`
- Auth: `Authorization: Bearer <jwt>` header
- Errors: `{"detail": "error message"}` with appropriate HTTP status code
- Pagination: not needed for MVP (user link counts expected low)

### Redis Key Patterns
- `link:{emoji_code}` → original URL string (TTL = expiration or none)
- `ratelimit:redirect:{ip}` → counter (TTL = 60s)
- `ratelimit:create:{user_id}` → counter (TTL = 3600s)

### Docker Network
- All services on default `emojink_default` bridge network
- Service names as hostnames: `backend`, `postgres`, `redis`
- Only nginx exposes port <PORT> to host
