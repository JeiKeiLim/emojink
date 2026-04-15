# Spec: Emojink — Emoji URL Shortener

Date: 2026-04-09

## Purpose
Build a public-facing emoji URL shortener that transforms long URLs into fun, shareable emoji-based short links. The service emphasizes viral moments through playful animations, shareable visual cards, and a trending leaderboard. Self-hosted via Docker Compose at <PUBLIC_HOST>.

## Tech Stack
- **Backend**: Python 3.12+ with FastAPI, Uvicorn (ASGI server)
- **Frontend**: React 18+ with TypeScript, Vite (build tool)
- **Database**: PostgreSQL 16
- **Cache**: Redis 7
- **Reverse Proxy**: Nginx (Alpine)
- **Containerization**: Docker Compose v3
- **Auth**: JWT (python-jose), bcrypt password hashing (passlib)
- **ORM**: SQLAlchemy 2.0 + Alembic migrations

## Design Direction
Playful Pastel with ADHD-level chaos energy. See `.tenet/DESIGN.md` for full design system. Approved mockup: `.tenet/visuals/2026-04-09-02-mockup-playful-pastel.html`. Interactive prototype: `.tenet/visuals/2026-04-09-04-prototype-full-flow.html`.

## API Endpoints

| Method | Path | Auth | Description |
|--------|------|------|-------------|
| POST | /api/auth/register | No | Create new account (email, password) |
| POST | /api/auth/login | No | Login, returns JWT access token |
| GET | /api/auth/me | Yes | Get current user info |
| POST | /api/links | Yes | Create short link (url, expiration) |
| GET | /api/links | Yes | List user's own links |
| GET | /api/links/{id}/analytics | Yes | Get analytics for a specific link |
| DELETE | /api/links/{id} | Yes | Delete a link |
| GET | /api/trending | No | Get top trending links (public) |
| GET | /{emoji_code} | No | Redirect to original URL (the core shortener) |

## Database Schema

### users
| Column | Type | Constraints |
|--------|------|-------------|
| id | UUID | PK, default gen_random_uuid() |
| email | VARCHAR(255) | UNIQUE, NOT NULL |
| password_hash | VARCHAR(255) | NOT NULL |
| created_at | TIMESTAMP | NOT NULL, default NOW() |

### links
| Column | Type | Constraints |
|--------|------|-------------|
| id | UUID | PK, default gen_random_uuid() |
| user_id | UUID | FK -> users.id, NOT NULL |
| emoji_code | VARCHAR(20) | UNIQUE, NOT NULL, indexed |
| original_url | TEXT | NOT NULL |
| click_count | INTEGER | NOT NULL, default 0 |
| expires_at | TIMESTAMP | NULLABLE (null = never expires) |
| created_at | TIMESTAMP | NOT NULL, default NOW() |

### click_events
| Column | Type | Constraints |
|--------|------|-------------|
| id | UUID | PK, default gen_random_uuid() |
| link_id | UUID | FK -> links.id, NOT NULL, indexed |
| clicked_at | TIMESTAMP | NOT NULL, default NOW(), indexed |
| ip_address | VARCHAR(45) | NULLABLE |
| user_agent | TEXT | NULLABLE |
| referrer | TEXT | NULLABLE |
| country | VARCHAR(2) | NULLABLE (ISO 3166-1 alpha-2) |

## Emoji Code Generation
- Curated set of ~200 single-codepoint emoji (no ZWJ, no skin tones, no flags)
- Variable length: start with 2 emoji, retry with 3 on collision, up to 5 max
- Selection: random pick from curated set, collision check against DB
- Storage: raw Unicode string in PostgreSQL, same as Redis key
- With 200 emoji: 2-char = 40,000 combos, 3-char = 8M combos

## Auth Flow
1. User submits email + password to POST /api/auth/register
2. Server validates email format and password length (min 8 chars)
3. Password is hashed with bcrypt (passlib)
4. User record created in PostgreSQL
5. Server returns JWT access token (HS256, 24h expiry)
6. For login: verify email exists, verify password against hash, return JWT
7. Protected endpoints validate JWT in Authorization: Bearer header
8. No password reset flow (MVP)

## Redis Caching Strategy
- **Redirect lookup**: Key = `link:{emoji_code}`, Value = original_url, TTL = link expiration (or no TTL for never-expires)
- **Rate limit (redirects)**: Key = `ratelimit:redirect:{ip}`, INCR + EXPIRE 60s, limit 300/min
- **Rate limit (creation)**: Key = `ratelimit:create:{user_id}`, INCR + EXPIRE 3600s, limit 50/hour
- **Cache-aside pattern**: On redirect miss, fetch from PostgreSQL, populate Redis

## Analytics
- Click events logged asynchronously via FastAPI BackgroundTasks after redirect response
- GeoIP: use IP address for country lookup (lightweight library, no external API)
- User-agent parsing for device/browser breakdown
- Aggregation queries on click_events table for dashboard charts
- Data retained forever (no purge policy)

## Docker Compose Architecture
```
nginx (port <PORT>:80)
  ├── /* → React static files (built into nginx container)
  ├── /api/* → proxy_pass to backend:8000
  └── /{emoji} → proxy_pass to backend:8000
backend (internal port 8000)
  ├── FastAPI + Uvicorn
  ├── connects to postgres:5432
  └── connects to redis:6379
postgres (internal port 5432)
  └── named volume: pgdata
redis (internal port 6379)
  └── named volume: redisdata
```

## Success Criteria
1. User can sign up with email/password and receive a JWT token
2. User can paste a URL and receive a 2-5 emoji short link
3. Visiting the emoji link redirects to the original URL in <50ms (cache hit)
4. User can view click analytics with timeline chart, referrer, device, and geo data
5. User can set preset expiration (1h, 24h, 7d, 30d, never) on links
6. Confetti animation and fun sounds play on link creation
7. Homepage shows a public trending leaderboard of most-clicked links
8. One-click copy-to-clipboard of the emoji link
9. User dashboard to view, delete, and manage their own links

## Out of Scope
- Custom emoji picker (users choose their own emoji)
- OAuth / social login
- Password reset flow
- Email verification
- Custom domains
- QR code generation
- Webhook integrations
- SSL/TLS (handled externally)
- User admin panel
- Link edit (change destination URL)
