# emojink

A playful emoji-based URL shortener with a social layer — public profiles, badges, reactions, and a chaos-pastel design system. Built end-to-end (FastAPI + React + Postgres + Redis + nginx) to exercise the [tenet](https://github.com/JeiKeiLim/tenet) autonomous development loop on a real product.

This repository is the *artifact* of a long-running tenet session, not a hand-written codebase. Every commit was authored by a tenet-dispatched worker through `tenet_start_job` → `tenet_start_eval` → critic gates. The full job DAG, decompositions, and journals live under `.tenet/` so you can replay the reasoning end-to-end.

## What's inside

```
backend/         FastAPI app — auth, links, profiles, reactions, badges,
                 trending, share-card PNG renderer, interstitial HTML route
frontend/        React + Vite SPA — landing, dashboard, my-links, trending,
                 public link page, public profile, settings, badge grid,
                 share card modal, candidate→reroll→keep flow
nginx/           Reverse proxy that fronts the SPA and the API on a single port
tests/acceptance Playwright end-to-end specs (v1 + v2 + golden-path oracle)
.tenet/          Specs, decompositions, visual mockups, journals, knowledge
                 entries, harness, and the SQLite runtime state — the full
                 tenet artifact tree from the session that built this repo
docker-compose.yml  All-in-one local stack (env-driven via .env)
.env.example     Copy to .env and edit before bringing the stack up
```

## Features

- **Emoji short links** — paste a URL, get a short code made from a curated single-codepoint emoji set
- **Candidate / re-roll / keep flow** — preview a candidate emoji code, re-roll up to 3 times, then commit
- **Public profiles** at `/@{username}` with bio, avatar emoji, public link list, and badge grid
- **Badge system** — first-link, century-club, viral, mega-viral, collector, hoarder, reaction-magnet, crowd-pleaser, traffic-god, re-roll-junkie. Server-side evaluator + unlock celebration toast wired through a typed event bus
- **Reactions** — five canonical emoji reactions (🔥 😍 🤯 💯 🎯) on any public link, IP-hashed to prevent spam
- **Trending** — top 20 links by click count, includes the most-used reaction emoji per row
- **Interstitial redirect** — `GET /{emoji}` returns a chaos-party HTML interstitial with OG meta tags + 1.5s JS redirect (SSRF-guarded destination metadata fetcher backs the OG preview)
- **Server-rendered share cards** — `GET /api/share/{link_id}/card.png` produces a 1200×628 PNG with QR code + emoji + stats, suitable for social previews
- **Username claim modal** — non-blocking floating card prompted on first login

## Quick start

Docker Desktop required.

```bash
cp .env.example .env          # default: PUBLIC_HOST=localhost:8080
docker compose up -d --build  # bring up postgres, redis, backend, frontend, nginx
open http://localhost:8080    # or whatever PUBLIC_HOST you set
```

To override host/port (e.g. for port forwarding behind a domain), edit `.env`:

```env
PUBLIC_HOST=your.domain:9000
NGINX_HOST_PORT=9000
```

`docker-compose.yml` reads every host port and the public host from `.env` with sensible defaults — no env file means `localhost:8080` and friends.

## Running tests

```bash
# Backend unit tests (against the running docker stack)
cd backend && pytest

# Frontend unit tests
cd frontend && npm test

# Playwright end-to-end suite
npx playwright test tests/acceptance/

# The standing golden-path regression oracle (single sequential test)
npx playwright test tests/acceptance/golden-path.spec.ts
```

The `golden-path.spec.ts` test is the "if this is red, your UI wiring is broken" oracle — it walks the full authed social loop (signup → claim username → save settings → My Profile → create link via candidate flow → badge unlock toast → trending → public link page → click creator → public profile) in one sequential assertion chain.

`BASE_URL` defaults to `http://localhost:8080`. Override via `BASE_URL=http://your.host:9000 npx playwright test ...` if your stack runs elsewhere.

## Tenet artifacts

If you want to see how this repo was built rather than just what it does:

| Path | What's there |
|---|---|
| `.tenet/spec/` | Two spec generations (v1 emojink shortener, v2 social iteration) |
| `.tenet/decomposition/` | The DAG of jobs each spec was broken into |
| `.tenet/interview/` | The Socratic interview transcripts that crystallized each spec |
| `.tenet/visuals/` | Self-contained HTML mockups + interactive prototypes |
| `.tenet/harness/current.md` | The quality contract every job is evaluated against (iron laws, danger zones) |
| `.tenet/journal/` | Append-only completion summaries from every job (inc. failures) |
| `.tenet/knowledge/` | Reusable technical findings (research notes, gotchas) |
| `.tenet/.state/tenet.db` | SQLite runtime state — boot a tenet session here and `tenet_continue()` picks up from the last completed job |

## Architecture notes

- **Single-port public surface**: nginx routes `/api/*` to the backend, `/@username` and `/p/{emoji}` to the SPA, and `/{emoji}` to the backend's interstitial route. Everything is reachable through one host port.
- **Profile state has one source of truth**: `frontend/src/contexts/ProfileContext.tsx` owns `/api/profiles/me` and exposes `useProfile()`. Navbar, Landing, and Settings all read from it; settings save calls `refresh()` so the navbar updates without a page reload.
- **Badge unlock pipeline**: backend evaluator returns `newly_earned: string[]` on profile/me + badges responses. A central axios response interceptor (`frontend/src/lib/badgeEvents.ts`) extracts those slugs and publishes on a typed event bus. `BadgeContext` subscribes once, dedupes per-session via a `Set`, and fires `BadgeUnlockToast`. Adding a new caller doesn't require a `celebrate()` call site — it just works.
- **Interstitial OG meta**: every emoji short link served at `GET /{emoji}` returns a Jinja2-rendered HTML page (autoescape on) with `og:image` pointing at the share-card PNG endpoint, so social platforms get a rich preview.
- **SSRF-guarded destination fetcher**: backend resolves the destination URL via DNS, blocks loopback / private / link-local IPs, enforces 5s timeout + 512KB cap, and uses a polite User-Agent string.

## License

Not currently licensed. Add a license before public use.

## Acknowledgments

This entire codebase — including this README — was authored autonomously through tenet. See `.tenet/journal/2026-04-14_*.md` for the session-by-session story.
