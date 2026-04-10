# e2e-3 final integration 3 of 9 passed

type: journal
source_job: 0f93eeb3-a5f0-46e7-ac8b-744364ee12c9
job_name: Final E2E Integration
created: 2026-04-09T14:05:47.438Z

## Findings

- **event**: e2e-3 Final E2E Integration — 3/9 passed, 6/9 failed
- **passed**: S5 (trending), A1 (unauth 401), A2 (analytics 403)
- **failed**: S1 (signup redirect), S2 (emoji redirect), S3 (analytics), S4 (expiration), S6 (link mgmt), S7 (rate limiting)
- **root_causes**: ["Frontend auth redirect broken — signup/login don't redirect to /dashboard after success","Nginx emoji routing broken — regex doesn't match percent-encoded emoji URLs in Docker","Missing alembic upgrade head in backend Dockerfile CMD"]
- **next_action**: Fix all 3 root causes, rebuild, re-test
