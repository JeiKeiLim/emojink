# e2e-3 final result 7 of 9 passed

type: journal
source_job: 0f93eeb3-a5f0-46e7-ac8b-744364ee12c9
job_name: Final E2E Integration
created: 2026-04-09T14:22:17.694Z

## Findings

- **event**: e2e-3 Final E2E Integration — 7/9 passed after 3 retries
- **passed**: S2 (redirect), S4 (expiration), S5 (trending), S6 (link mgmt), S7 (rate limiting), A2 (unauth 401), A5 (analytics 403)
- **failed**: S1 (signup redirect — useEffect not triggering navigate in production build), S3 (analytics NaN — rate limiter interference + empty page rendering)
- **root_causes_remaining**: ["Signup form redirect: useEffect watching isAuthenticated doesn't fire navigate in production. Likely React state batching or ProtectedRoute race condition.","Analytics page: rate limiter from previous test runs blocks click recording + analytics page may not render stat cards in headless Playwright"]
- **retries_exhausted**: true
