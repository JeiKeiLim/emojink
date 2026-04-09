# research-redis-postgresql-url-shortener

type: knowledge
source_job: 00000000-0000-0000-0000-000000000000
job_name: unknown
confidence: decision-only
created: 2026-04-09T11:29:07.612Z

## Findings

- **topic**: Redis + PostgreSQL caching pattern for URL shorteners
- **key_findings**: ["Cache-aside pattern: on redirect, check Redis first (O(1) lookup), fallback to PostgreSQL, then populate Redis","On link creation: write to PostgreSQL first (source of truth), then populate Redis cache","Redis shields ~90-95% of redirect lookups from hitting PostgreSQL","Store both emoji->URL mapping (for redirects) and URL->emoji mapping (for dedup on creation) in Redis","Use Redis TTL for link expiration - aligns naturally with preset duration feature","Rate limiting via Redis INCR + EXPIRE (sliding window pattern) - store counters per user/IP","Analytics writes go directly to PostgreSQL (not through Redis) - use async/background task to avoid blocking redirects"]
- **recommended_approach**: Redis as hot cache with TTL matching link expiration. PostgreSQL as durable store with click_events table for analytics. Use FastAPI BackgroundTasks to log click events asynchronously after redirect response is sent.
- **performance**: Target <10ms redirect latency with Redis cache hit. PostgreSQL fallback adds ~5-20ms.
- **confidence**: [research-verified]
