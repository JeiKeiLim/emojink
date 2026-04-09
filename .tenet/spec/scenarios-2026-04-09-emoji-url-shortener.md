# Scenarios: Emoji URL Shortener

Date: 2026-04-09

## Scenarios (Success)

### S1: New user signup and first link creation
1. User visits localhost:8080
2. Clicks "Sign Up", enters email "alice@example.com" and password "mypassword1"
3. Account is created, user is redirected to dashboard
4. Pastes "https://docs.google.com/spreadsheets/d/1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgVE2upms/edit"
5. Selects "Never" expiration, clicks "Make Magic"
6. Confetti animation fires, emoji link (e.g. localhost:8080/🐻🍒⚡) is displayed
7. User clicks "Copy to Clipboard" — link is in clipboard
8. Expected: link exists in "My Links" dashboard, click count starts at 0

### S2: Emoji link redirect works
1. Any person (authenticated or not) visits localhost:8080/🐻🍒⚡ in a browser
2. Browser sends percent-encoded request to server
3. Server decodes emoji, looks up in Redis (cache hit) or PostgreSQL (cache miss)
4. Returns 302 redirect to the original URL
5. Click is logged asynchronously (timestamp, IP, user-agent, referrer)
6. Expected: user lands on the original Google Docs page, redirect takes <50ms

### S3: Analytics dashboard shows accurate data
1. Authenticated link owner visits their link's analytics page
2. Sees total click count, clicks-over-time chart for last 7 days
3. Sees referrer breakdown (Direct 65%, Twitter 20%, etc.)
4. Sees device breakdown (Mobile 58%, Desktop 35%, Tablet 7%)
5. Sees geographic data with country counts
6. Expected: all metrics update within 30 seconds of new clicks

### S4: Link expiration works correctly
1. User creates a link with "24 hours" expiration
2. Within 24 hours: link redirects normally
3. After 24 hours: visiting the emoji URL shows "Link expired" page
4. Expected: Redis TTL auto-expires the cache entry, PostgreSQL marks link as expired

### S5: Trending leaderboard shows popular links
1. Visitor (authenticated or not) views the trending section on homepage
2. Sees top links ranked by click count in descending order
3. Each entry shows emoji code, click count, and time since creation
4. Expected: leaderboard updates as click counts change

### S6: User manages their links
1. Authenticated user visits "My Links" dashboard
2. Sees all their created links with emoji codes, original URLs, click counts, creation dates
3. Can delete a link — confirmation prompt, then link is removed and no longer redirects
4. Expected: deleted link returns 404, removed from Redis and PostgreSQL

### S7: Rate limiting prevents abuse
1. An IP address makes 301+ redirect requests in 1 minute
2. Server returns 429 Too Many Requests for subsequent requests
3. A user tries to create 51st link within 1 hour
4. Server returns 429 with message "Rate limit exceeded, try again later"
5. Expected: rate limits reset after the window passes

## Anti-Scenarios (Failure)

### A1: Emoji collision causes link overwrite
- Two different URLs must NEVER be assigned the same emoji code
- The variable-length retry mechanism must guarantee uniqueness before persisting
- If 2-emoji space is exhausted, system extends to 3 emojis (never overwrites)

### A2: Unauthenticated user can create links
- Creating short links requires a valid JWT token
- The /api/shorten endpoint must reject requests without valid auth
- Redirect (GET /:emoji) does NOT require auth

### A3: Plaintext password storage
- Passwords must NEVER be stored in plaintext
- Must use bcrypt or equivalent one-way hash
- Raw passwords must never appear in logs, error messages, or API responses

### A4: Expired links still redirect
- Once a link passes its expiration time, it must NOT redirect
- Redis TTL should auto-expire, but PostgreSQL must also check expiration on fallback
- No stale cache entries: if PostgreSQL says expired, Redis entry must be cleared

### A5: Analytics leak between users
- User A must NOT see analytics for User B's links
- Analytics endpoints must verify link ownership before returning data
- The trending leaderboard shows click counts but NOT the destination URLs (privacy)

### A6: SQL injection or XSS via URL input
- User-provided URLs must be validated and sanitized
- Emoji codes are server-generated from a curated set — never user-provided
- All user input displayed in the frontend must be escaped

### A7: Service crashes under load
- Docker containers must have restart policies
- Redis and PostgreSQL data must survive container restarts (persistent volumes)
- Rate limiting prevents a single user from overloading the system
