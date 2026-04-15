# Harness: Quality Contract — Emojink

## Formatting & Linting
- **Backend (Python)**: ruff format + ruff check (replaces black + flake8)
- **Frontend (TypeScript)**: eslint + prettier
- **Enforcement**: eval gate checks lint on every job

## Testing Requirements
- **Backend**: pytest, target >= 80% coverage for new code
- **Frontend**: vitest + React Testing Library for unit tests
- **E2E**: Playwright for acceptance tests
- **All tests**: must assert correct outcomes, not just absence of errors (see decomposition phase rules)

## Architecture Rules
- Backend and frontend are completely decoupled — communicate only via REST API
- All API responses use consistent JSON envelope: `{"data": ..., "error": ...}`
- All database access goes through SQLAlchemy models — no raw SQL in route handlers
- Redis is a cache only — PostgreSQL is the source of truth for all data
- Emoji code generation is a backend-only concern — frontend never generates codes
- All containers communicate via Docker internal network — only nginx exposes the public port (configurable via NGINX_HOST_PORT)
- Frontend is built to static files and served by nginx — no Node.js server in production

## Code Principles
- Prefer composition over inheritance
- Explicit over implicit
- Functions do one thing
- Type hints on all Python function signatures
- TypeScript strict mode enabled
- No any types in TypeScript
- Environment variables for all configuration (DATABASE_URL, REDIS_URL, JWT_SECRET, etc.)

## Danger Zones (do not modify)
- `docker-compose.yml` service definitions (port mappings now read from .env with localhost:8080 default) — do not hardcode environment-specific values back into compose
- `alembic/versions/` — never delete or modify existing migration files, only add new ones
- `.tenet/` — never modify from dev jobs
- `nginx/nginx.conf` routing rules for /api/* and /{emoji} — changing these breaks the single-entry-point architecture

## Iron Laws
1. Passwords are NEVER stored in plaintext — always bcrypt hashed via passlib
2. JWT secret is loaded from environment variable, never hardcoded
3. Emoji codes are generated server-side from the curated set — never user-provided
4. Rate limiting is enforced on both link creation (50/hr/user) and redirects (300/min/IP)
5. Click events are logged asynchronously — redirect response must not wait for analytics write
6. All user input displayed in frontend must be escaped (XSS prevention)
7. Link ownership is verified before showing analytics or allowing deletion
8. Docker volumes persist PostgreSQL and Redis data across container restarts
9. The curated emoji set contains only single-codepoint emoji (no ZWJ, no skin tones, no flags)
10. DESIGN.md is read before any frontend job — visual consistency is mandatory
22. Public host and ports are configured via .env (PUBLIC_HOST, NGINX_HOST_PORT, etc.) with localhost:8080 as the default. Do NOT hardcode hostnames or ports in production source.
