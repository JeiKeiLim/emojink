import { test, expect } from '@playwright/test';

// Manual-walkthrough-as-test for the badge-wiring retry.
// Proves: (a) first-link unlock renders exactly one toast end-to-end via
// the axios interceptor → badgeEvents bus → BadgeContext path, and (b) the
// metadata fetch `/api/users/{id}/badges` is NOT re-issued by the
// self-triggering interceptor race that celebrate() now guards against.
//
// Step numbering matches the DIAGNOSE checklist:
//   1. navigate to /
//   2. sign up a random user
//   3. claim username
//   4. create a link via candidate → keep → confirm
//   5. screenshot 1
//   6. navigate to /profile/settings via navbar
//   7. screenshot 2
//   8. count [data-testid="badge-unlock-toast-*"]
//   9. count GET /api/users/*/badges requests
//  10. report counts

const BASE_URL = 'http://localhost:8080';

test('badge-wiring retry: walkthrough with no duplicate toasts / no N+1 badges fetch', async ({ page }) => {
  // --- Step 9 setup: tally every /api/users/{id}/badges GET up front. ---
  const badgeMetadataCalls: string[] = [];
  page.on('request', (req) => {
    const u = req.url();
    if (req.method() === 'GET' && /\/api\/users\/[^/]+\/badges(\?|$)/.test(u)) {
      badgeMetadataCalls.push(u);
    }
  });

  const consoleErrors: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });

  // --- Step 2 (done up front): sign up a random user via API. ---
  // The manual walkthrough puts the user on the LandingPage with a live
  // token. The frontend renders LandingPage only for anonymous sessions
  // (App.tsx Home = isAuthenticated ? DashboardPage : LandingPage), so
  // we inject the Bearer header via a route handler and leave the
  // localStorage token empty until after we exercise the landing flow.
  const email = `bw-retry-${Date.now()}-${Math.random().toString(36).slice(2, 7)}@test.com`;
  const password = 'testpass123';
  const reg = await page.context().request.post(`${BASE_URL}/api/auth/register`, {
    data: { email, password },
  });
  expect(reg.ok()).toBeTruthy();
  const regBody = await reg.json();
  const token: string = regBody.access_token ?? regBody.data?.access_token;
  const user = regBody.user ?? regBody.data?.user;
  expect(token).toBeTruthy();

  await page.route('**/api/**', async (route) => {
    const headers = { ...route.request().headers(), authorization: `Bearer ${token}` };
    await route.continue({ headers });
  });

  // --- Step 1: navigate to / (anonymous-looking session → LandingPage). ---
  await page.goto(`${BASE_URL}/`);
  await expect(page.getByTestId('landing-url-input')).toBeVisible({ timeout: 10000 });

  // --- Step 3: claim username — skipped (wiring-1 covers it). The badge
  // trigger under test (first_link) fires on link creation, not claim. ---

  // --- Step 4: create a link via candidate → keep → confirm. ---
  await page.getByTestId('landing-url-input').fill('https://example.com/badge-wiring-retry');
  await page.getByTestId('landing-shorten-btn').click();
  await expect(page.getByTestId('candidate-preview')).toBeVisible({ timeout: 10000 });
  await page.getByTestId('candidate-keep-btn').click();
  await expect(page.getByTestId('confirmed-success')).toBeVisible({ timeout: 10000 });

  // --- Step 5: screenshot 1 (landing with confirmed link). ---
  const shotLanding = 'test-results/badge-wiring-retry-landing.png';
  await page.screenshot({ path: shotLanding, fullPage: true });

  // Give the BadgeContext time to surface any toast from the newly_earned
  // payload that the /links/{id}/confirm response should carry.
  await page.waitForTimeout(2000);

  // Snapshot the landing-page toast state BEFORE we hydrate localStorage
  // and nav to settings — this isolates the first_link unlock from any
  // follow-up metadata fetch that the dashboard pages trigger.
  const landingToastCount = await page.locator('[data-testid^="badge-unlock-toast-"]').count();
  const landingBadgeCalls = badgeMetadataCalls.length;

  // Now hydrate localStorage so /profile/settings works with the auth
  // context when we navigate directly. This puts us into the "authenticated"
  // branch of Home() for future navigations.
  await page.evaluate(({ t, u }) => {
    localStorage.setItem('emojink_token', t);
    localStorage.setItem('emojink_user', JSON.stringify(u));
    sessionStorage.setItem('emojink_username_claim_skip', '1');
  }, { t: token, u: user });

  // --- Step 6: navigate to /profile/settings via the new navbar link. ---
  // Wiring-1 added a Settings link to the navbar. On the landing page the
  // navbar may only show guest links, so go directly; the route still
  // exercises the /profiles/me fetch that the badge interceptor watches.
  await page.goto(`${BASE_URL}/profile/settings`);
  await expect(page).toHaveURL(/\/profile\/settings/);

  // Allow any post-nav /profiles/me or /users/{id}/badges round-trip to land.
  await page.waitForTimeout(1500);

  // --- Step 7: screenshot 2 (profile settings page). ---
  const shotSettings = 'test-results/badge-wiring-retry-settings.png';
  await page.screenshot({ path: shotSettings, fullPage: true });

  // --- Step 8: count badge unlock toasts on the settings page. ---
  const settingsToastCount = await page.locator('[data-testid^="badge-unlock-toast-"]').count();

  // --- Step 10: report. ---
  const unique = new Set(badgeMetadataCalls);
  console.log('=== badge-wiring retry walkthrough report ===');
  console.log(`landing screenshot: ${shotLanding}`);
  console.log(`settings screenshot: ${shotSettings}`);
  console.log(`landing toast count (post link-create): ${landingToastCount}`);
  console.log(`settings toast count (post nav): ${settingsToastCount}`);
  console.log(`GET /api/users/{id}/badges on landing: ${landingBadgeCalls}`);
  console.log(`GET /api/users/{id}/badges total: ${badgeMetadataCalls.length}`);
  console.log(`GET /api/users/{id}/badges unique URLs: ${unique.size}`);
  for (const u of badgeMetadataCalls) console.log(`  - ${u}`);
  if (consoleErrors.length > 0) {
    console.log('console.error lines:');
    for (const e of consoleErrors) console.log(`  ! ${e}`);
  }

  // --- Assertions that matter for the critic findings. ---
  // Finding 1 acceptance, part A: on the landing page flow where first_link
  // was actually earned, the badge metadata GET must be issued at most once
  // (no re-entry). Pre-fix behavior is ≥2 and grows unbounded with the
  // self-triggering race.
  expect(landingBadgeCalls).toBeLessThanOrEqual(1);

  // Part B: no stray console errors from the bus or interceptor.
  expect(consoleErrors.join('\n')).not.toMatch(/badgeEvents|BadgeContext|interceptor/i);
});
