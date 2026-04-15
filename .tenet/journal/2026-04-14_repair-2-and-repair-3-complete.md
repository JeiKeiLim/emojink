# repair-2 and repair-3 complete

type: journal
source_job: 3e5cc0ec-932c-43b6-bea6-171b648a3eeb
job_name: f13-frontend-top-reaction-on-trending
created: 2026-04-14T10:17:22.625Z

## Findings

- **repair-2**: b00905c — F13 frontend wired. TrendingItem type extended, render span added, 4 vitest cases. All 3 critics PASS. Live Playwright shows seeded row renders '· ❤️1.5k' per spec; 19 non-reacted rows hide span.
- **repair-3**: 70b4183 — 🎉 added to EMOJI_SET (Option A). Reaction allowlist untouched (Iron Law 16 intact). All 3 critics PASS. Live smoke: PATCH /me without avatar_emoji returns 200 (was 422).
- **remaining**: repair-4 still running (Playwright test drift, v1 + v2). test_profiles.py cross-module event-loop pollution still unaddressed.
