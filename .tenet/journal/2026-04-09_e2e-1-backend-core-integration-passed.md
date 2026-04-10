# e2e-1 backend core integration passed

type: journal
source_job: d3230794-3288-4a34-a82c-4f48cbb6a54b
job_name: Integration: Backend Core
created: 2026-04-09T12:57:08.931Z

## Findings

- **event**: e2e-1 Integration: Backend Core — ALL PASSED
- **details**: 7/7 tests passed: health check (200), auth flow (register+me), link creation (201 with emoji code), redirect (302), Redis caching (functional), link deletion (204 + 404 after), auth protection (401 without JWT). No failures.
- **note**: Redis cache hit not measurably faster via curl due to network overhead — both requests ~34ms. Functionally correct.
