# wiring-1 and wiring-2 complete

type: journal
source_job: 57829956-e254-4735-9aa0-8d50c8ee9868
job_name: badge-unlock-toast-trigger-wiring
created: 2026-04-14T13:59:40.465Z

## Findings

- **wiring-1**: 21450a4 — navbar Settings + My Profile entries for authed users. All 3 critics PASS. Operational note: docker frontend container was stale, needed rebuild before Playwright eval passed.
- **wiring-1 followup noted**: LandingPage 'Go to Profile →' nudge is present in code but unreachable in live navigation — App.tsx routes authed users to DashboardPage, not LandingPage. Unit-tested but dead UI path. Candidate for a future wiring touch-up.
- **wiring-2 initial**: 35a5059 — badge interceptor + bus. code_critic FAILED with 4 findings: (1) self-triggering race on /users/{id}/badges, (2) dead celebrateFromResponse, (3) broken cleanup loop, (4) no real walkthrough.
- **wiring-2 retry**: f30be75 — sealed shownRef pre-await, deleted dead surface, added _resetForTests, real Playwright walkthrough proves 1 toast + 1 metadata fetch. code_critic PASS, playwright_eval PASS, test_critic initially failed on weak assertions → closed by wiring-2-test-strengthen.
- **wiring-2 test strengthen**: tightened walkthrough: exact-count assertions (toast count 1, metadata fetch count 1 across 3 concurrent /profiles/me calls), positive badge-unlock-toast-first-link visible check, replaced waitForTimeout with waitForResponse/toBeVisible. 1 passed in 3.6s.
- **next**: wiring-3 — standing golden-path Playwright regression (depends on wiring-1 and wiring-2, both now done)
