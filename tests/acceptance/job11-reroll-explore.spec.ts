import { test, expect, request } from '@playwright/test';

// Exploratory Playwright test for job-11 reroll-ui-creation-flow.
// Bypasses SignupPage (which has a separate test-helper bug) by
// registering via API and injecting the token into localStorage.

const BASE = process.env.BASE_URL ?? 'http://localhost:8080';

async function authedSession(page: any) {
  const api = await request.newContext();
  const email = `j11-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@test.com`;
  const reg = await api.post(`${BASE}/api/auth/register`, {
    data: { email, password: 'testpass123' },
  });
  const body: any = await reg.json();
  const token: string = body.access_token || body.data?.access_token;
  await page.addInitScript((t: string) => {
    window.localStorage.setItem('emojink_token', t);
  }, token);
  return { email, token };
}

test.describe('job-11: reroll UI creation flow (live app)', () => {
  test('full state machine: idle → candidate → reroll → confirmed; no reroll post-confirm', async ({ page }) => {
    // Register to get a token, but keep token OUT of localStorage so
    // `/` renders LandingPage (auth'd users see DashboardPage). Inject
    // Authorization header via route interception for the API calls.
    const api = await request.newContext();
    const email = `j11f-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@test.com`;
    const reg = await api.post(`${BASE}/api/auth/register`, {
      data: { email, password: 'testpass123' },
    });
    const body: any = await reg.json();
    const token: string = body.access_token || body.data?.access_token;
    await page.route('**/api/links/**', async (route) => {
      const headers = { ...route.request().headers(), authorization: `Bearer ${token}` };
      await route.continue({ headers });
    });
    await page.goto(`${BASE}/`);

    // idle
    const input = page.getByTestId('landing-url-input');
    await expect(input).toBeVisible();
    await page.screenshot({ path: 'test-results/job11-01-idle.png', fullPage: true });
    await input.fill('https://example.com/job11-full');
    await page.getByTestId('landing-shorten-btn').click();

    // candidate
    const preview = page.getByTestId('candidate-preview');
    await expect(preview).toBeVisible({ timeout: 5000 });
    await page.screenshot({ path: 'test-results/job11-02-candidate.png', fullPage: true });
    const emoji1 = await page.getByTestId('candidate-emoji').textContent();
    expect(emoji1?.length).toBeGreaterThan(0);

    const reroll = page.getByTestId('candidate-reroll-btn');
    await expect(reroll).toBeVisible();
    await expect(page.getByTestId('candidate-keep-btn')).toBeVisible();
    await expect(reroll).toContainText('Re-roll (3 left)');
    await expect(reroll).toBeEnabled();

    // 3 rerolls — should land at 0 left + disabled + hint visible
    await reroll.click();
    await expect(reroll).toContainText('Re-roll (2 left)');
    await reroll.click();
    await expect(reroll).toContainText('Re-roll (1 left)');
    await reroll.click();
    await expect(reroll).toContainText('Re-roll (0 left)');
    await expect(reroll).toBeDisabled();
    await expect(page.getByTestId('no-rerolls-hint')).toBeVisible();
    await page.screenshot({ path: 'test-results/job11-03-rerolls-exhausted.png', fullPage: true });

    // 4th click: disabled, should NOT trigger another request
    await reroll.click({ force: true }).catch(() => {});
    await expect(reroll).toContainText('Re-roll (0 left)');

    // confirm
    await page.getByTestId('candidate-keep-btn').click();
    await expect(page.getByTestId('confirmed-success')).toBeVisible({ timeout: 5000 });

    // CopyButton present, reroll gone
    await expect(page.getByTestId('copy-button')).toBeVisible();
    await expect(page.getByTestId('candidate-reroll-btn')).toHaveCount(0);
    await expect(page.getByTestId('candidate-preview')).toHaveCount(0);
    await page.screenshot({ path: 'test-results/job11-04-confirmed.png', fullPage: true });
  });

  test('reroll button never appears on MyLinks or public link page', async ({ page }) => {
    const { token } = await authedSession(page);

    // create + confirm a link via API
    const api = await request.newContext();
    const cand = await api.post(`${BASE}/api/links/candidate`, {
      data: { url: 'https://example.com/job11-navaway' },
      headers: { Authorization: `Bearer ${token}` },
    });
    const candBody: any = await cand.json();
    const candData = candBody.data ?? candBody;
    const conf = await api.post(
      `${BASE}/api/links/candidate/${candData.candidate_id}/confirm`,
      { headers: { Authorization: `Bearer ${token}` } },
    );
    const confBody: any = await conf.json();
    const link = confBody.data ?? confBody;

    await page.goto(`${BASE}/my-links`);
    await expect(page.locator('button:has-text("Re-roll")')).toHaveCount(0);
    await expect(page.getByTestId('candidate-reroll-btn')).toHaveCount(0);

    await page.goto(`${BASE}/p/${encodeURIComponent(link.emoji_code)}`);
    await expect(page.locator('button:has-text("Re-roll")')).toHaveCount(0);
    await expect(page.getByTestId('candidate-reroll-btn')).toHaveCount(0);
  });

  test('empty URL keeps Shorten button disabled', async ({ page }) => {
    // Unauthed user sees LandingPage at `/`
    await page.goto(`${BASE}/`);
    await expect(page.getByTestId('landing-shorten-btn')).toBeDisabled();
  });
});
