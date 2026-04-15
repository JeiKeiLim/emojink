import { test, expect, type Page } from '@playwright/test';

// Acceptance tests for Emojink v2 social iteration — FRONTEND / UI layer.
// These drive a real browser through the v2 candidate → keep flow on the
// LandingPage and assert observable behavior (DOM, clipboard, downloads).
//
// History: the original version of this file was written against an
// older direct create flow (signup → dashboard → button[type="submit"] →
// [data-testid="short-url"]). The implementation now uses a candidate →
// re-roll → keep flow that lives on LandingPage with explicit data-testid
// hooks. These tests were updated to match the actual DOM and the new
// candidate flow.

const BASE_URL = process.env.BASE_URL ?? 'http://localhost:8080';

interface AuthInfo {
  email: string;
  token: string;
  user: { id: string; email: string };
}

// Register a user via API and route /api/** with a Bearer header so the
// LandingPage stays visible at `/` (no token in localStorage means the
// auth context treats the session as anonymous and renders LandingPage).
async function signupRouteAuth(page: Page): Promise<AuthInfo> {
  const email = `vf-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@test.com`;
  const password = 'testpass123';
  const api = page.context().request;
  const reg = await api.post(`${BASE_URL}/api/auth/register`, {
    data: { email, password },
  });
  expect(reg.ok()).toBeTruthy();
  const body = await reg.json();
  const token: string = body.access_token ?? body.data?.access_token;
  const user = body.user ?? body.data?.user;
  expect(token).toBeTruthy();
  await page.route('**/api/**', async (route) => {
    const headers = { ...route.request().headers(), authorization: `Bearer ${token}` };
    await route.continue({ headers });
  });
  return { email, token, user };
}

// Register + put token in localStorage so the frontend auth context picks
// it up. Use this for tests that need to visit protected frontend pages
// like /my-links or /profile/settings.
async function signupLocalStorageAuth(page: Page): Promise<AuthInfo> {
  const email = `vl-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@test.com`;
  const password = 'testpass123';
  const api = page.context().request;
  const reg = await api.post(`${BASE_URL}/api/auth/register`, {
    data: { email, password },
  });
  expect(reg.ok()).toBeTruthy();
  const body = await reg.json();
  const token: string = body.access_token ?? body.data?.access_token;
  const user = body.user ?? body.data?.user;
  expect(token).toBeTruthy();
  await page.goto(`${BASE_URL}/`);
  await page.evaluate(
    ({ t, u }) => {
      localStorage.setItem('emojink_token', t);
      localStorage.setItem('emojink_user', JSON.stringify(u));
      // Skip the username-claim modal so it doesn't overlay other UI.
      sessionStorage.setItem('emojink_username_claim_skip', '1');
    },
    { t: token, u: user },
  );
  return { email, token, user };
}

// Drive the LandingPage candidate → keep flow end-to-end via the UI.
// Returns the confirmed emoji code parsed from the result card.
async function createOnLandingViaUI(page: Page, url: string): Promise<string> {
  await page.goto(`${BASE_URL}/`);
  await page.getByTestId('landing-url-input').fill(url);
  await page.getByTestId('landing-shorten-btn').click();
  await expect(page.getByTestId('candidate-preview')).toBeVisible({ timeout: 8000 });
  await page.getByTestId('candidate-keep-btn').click();
  await expect(page.getByTestId('confirmed-success')).toBeVisible({ timeout: 8000 });
  const code = (await page.getByTestId('confirmed-success').locator('.result-emoji').innerText()).trim();
  expect(code.length).toBeGreaterThan(0);
  return code;
}

async function createLinkViaApi(
  page: Page,
  token: string,
  url: string,
): Promise<{ id: string; emoji_code: string }> {
  const api = page.context().request;
  const cand = await api.post(`${BASE_URL}/api/links/candidate`, {
    data: { url },
    headers: { Authorization: `Bearer ${token}` },
  });
  expect(cand.ok()).toBeTruthy();
  const candData = (await cand.json()).data ?? (await cand.json());
  const conf = await api.post(
    `${BASE_URL}/api/links/candidate/${candData.candidate_id}/confirm`,
    { headers: { Authorization: `Bearer ${token}` } },
  );
  expect(conf.ok()).toBeTruthy();
  const link = (await conf.json()).data ?? (await conf.json());
  return { id: link.id, emoji_code: link.emoji_code };
}

test.describe('v2: Copy link bug fix (F1)', () => {
  test('copy button on landing confirmed-success writes to clipboard', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await signupRouteAuth(page);
    await createOnLandingViaUI(page, 'https://example.com/copy1');
    const copyBtn = page.getByTestId('confirmed-success').locator('[data-testid="copy-button"]').first();
    await expect(copyBtn).toBeVisible();
    await copyBtn.click();
    const clipboardText = await page.evaluate(() => navigator.clipboard.readText());
    expect(clipboardText).toBeTruthy();
    // Visual feedback: data-copied attribute flips
    await expect(copyBtn).toHaveAttribute('data-copied', 'true');
  });

  test('copy button on My Links row writes to clipboard', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    const auth = await signupLocalStorageAuth(page);
    const link = await createLinkViaApi(page, auth.token, 'https://example.com/copy2');
    await page.goto(`${BASE_URL}/my-links`);
    const copyBtn = page.locator('[data-testid="copy-button"]').first();
    await expect(copyBtn).toBeVisible({ timeout: 8000 });
    await copyBtn.click();
    const clipboardText = await page.evaluate(() => navigator.clipboard.readText());
    expect(clipboardText).toContain(link.emoji_code);
    await expect(copyBtn).toHaveAttribute('data-copied', 'true');
  });
});

test.describe('v2: Trending clickable + copy (F2, F13)', () => {
  test('clicking a trending row navigates to /p/{emoji}', async ({ page }) => {
    await page.goto(`${BASE_URL}/trending`);
    const firstRow = page.locator('[data-testid="trending-row"], [class*="trending"]').first();
    if (!(await firstRow.isVisible().catch(() => false))) test.skip(true, 'no trending rows yet');
    await firstRow.click();
    await expect(page).toHaveURL(/\/p\//);
  });

  test('clicking copy button on trending row does not navigate', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.goto(`${BASE_URL}/trending`);
    const firstRow = page.locator('[data-testid="trending-row"], [class*="trending"]').first();
    if (!(await firstRow.isVisible().catch(() => false))) test.skip(true, 'no trending rows yet');
    const startUrl = page.url();
    await firstRow.locator('[data-testid="copy-button"]').first().click();
    expect(page.url()).toBe(startUrl);
    const clipboardText = await page.evaluate(() => navigator.clipboard.readText());
    expect(clipboardText).toBeTruthy();
  });
});

test.describe('v2: Re-roll during creation (F12)', () => {
  test('re-roll button changes the emoji and decrements remaining count', async ({ page }) => {
    await signupRouteAuth(page);
    await page.goto(`${BASE_URL}/`);
    await page.getByTestId('landing-url-input').fill('https://example.com/reroll-ui');
    await page.getByTestId('landing-shorten-btn').click();

    const preview = page.getByTestId('candidate-preview');
    await expect(preview).toBeVisible({ timeout: 8000 });
    const initialEmoji = (await page.getByTestId('candidate-emoji').innerText()).trim();
    expect(initialEmoji.length).toBeGreaterThan(0);

    const rerollBtn = page.getByTestId('candidate-reroll-btn');
    await expect(rerollBtn).toContainText('Re-roll (3 left)');
    await rerollBtn.click();
    await expect(rerollBtn).toContainText('Re-roll (2 left)');
    const newEmoji = (await page.getByTestId('candidate-emoji').innerText()).trim();
    expect(newEmoji).not.toBe(initialEmoji);
  });

  test('after confirming, re-roll is no longer available on the success card', async ({ page }) => {
    await signupRouteAuth(page);
    await page.goto(`${BASE_URL}/`);
    await page.getByTestId('landing-url-input').fill('https://example.com/confirm-ui');
    await page.getByTestId('landing-shorten-btn').click();
    await expect(page.getByTestId('candidate-preview')).toBeVisible({ timeout: 8000 });
    await page.getByTestId('candidate-keep-btn').click();
    await expect(page.getByTestId('confirmed-success')).toBeVisible({ timeout: 8000 });
    // Re-roll button must be gone, candidate preview must be gone
    await expect(page.getByTestId('candidate-reroll-btn')).toHaveCount(0);
    await expect(page.getByTestId('candidate-preview')).toHaveCount(0);
  });
});

test.describe('v2: Profile page & settings (F8, F9)', () => {
  test('user can claim username via settings page', async ({ page }) => {
    await signupLocalStorageAuth(page);
    const username = `p${Date.now()}`.slice(0, 15);
    await page.goto(`${BASE_URL}/profile/settings`);
    await expect(page.getByTestId('profile-settings-page')).toBeVisible();
    await page.getByTestId('username-input').fill(username);
    await expect(page.getByTestId('username-availability')).toContainText('Available', { timeout: 5000 });
    await page.getByTestId('save-button').click();
    await expect(page.locator('text=/saved/i')).toBeVisible({ timeout: 5000 });
    await page.goto(`${BASE_URL}/@${username}`);
    await expect(page.getByTestId('profile-username')).toHaveText(`@${username}`);
  });

  test('public profile shows display name, bio, badges', async ({ page }) => {
    const auth = await signupLocalStorageAuth(page);
    const username = `dp${Date.now()}`.slice(0, 15);
    await page.goto(`${BASE_URL}/profile/settings`);
    await expect(page.getByTestId('profile-settings-page')).toBeVisible();
    await page.getByTestId('username-input').fill(username);
    await expect(page.getByTestId('username-availability')).toContainText('Available', { timeout: 5000 });
    await page.getByTestId('display-name-input').fill('Jamie P');
    await page.getByTestId('bio-input').fill('Pizza enthusiast');
    await page.getByTestId('save-button').click();
    await expect(page.locator('text=/saved/i')).toBeVisible({ timeout: 5000 });
    // Create a link via API so there's something to attribute
    await createLinkViaApi(page, auth.token, 'https://example.com/profile-link');
    await page.goto(`${BASE_URL}/@${username}`);
    await expect(page.getByTestId('public-profile-page')).toBeVisible();
    await expect(page.getByTestId('profile-display-name')).toHaveText('Jamie P');
    await expect(page.getByTestId('profile-bio')).toContainText('Pizza enthusiast');
    await expect(page.getByTestId('badge-grid')).toBeVisible();
  });

  test('toggling private hides the public profile', async ({ page }) => {
    await signupLocalStorageAuth(page);
    const username = `pr${Date.now()}`.slice(0, 15);
    await page.goto(`${BASE_URL}/profile/settings`);
    await expect(page.getByTestId('profile-settings-page')).toBeVisible();
    await page.getByTestId('username-input').fill(username);
    await expect(page.getByTestId('username-availability')).toContainText('Available', { timeout: 5000 });
    const toggle = page.getByTestId('public-toggle');
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-checked', 'false');
    await page.getByTestId('save-button').click();
    await expect(page.locator('text=/saved/i')).toBeVisible({ timeout: 5000 });
    await page.goto(`${BASE_URL}/@${username}`);
    await expect(page.getByTestId('public-profile-not-found')).toBeVisible();
  });
});

// Pre-check the rate limiter state before exercising the /{emoji_code}
// interstitial — the in-suite rate-limit test in emojink.spec.ts floods the
// redirect endpoint and can leave the per-IP bucket exhausted for tests that
// run after it. Skip cleanly instead of producing a noisy DOM-not-found error.
async function skipIfRedirectRateLimited(page: Page, encodedEmoji: string) {
  const probe = await page.context().request.get(
    `${BASE_URL}/${encodedEmoji}`,
    { maxRedirects: 0, failOnStatusCode: false },
  );
  if (probe.status() === 429) {
    test.skip(true, '/{emoji_code} rate limit exhausted by another test in this run');
  }
}

test.describe('v2: Interstitial page in browser (F3)', () => {
  test('visiting /{emoji} shows interstitial then auto-redirects', async ({ page }) => {
    const auth = await signupLocalStorageAuth(page);
    const link = await createLinkViaApi(page, auth.token, 'https://example.com/interstitial-test');
    const encoded = encodeURIComponent(link.emoji_code);
    await skipIfRedirectRateLimited(page, encoded);
    await page.goto(`${BASE_URL}/${encoded}`, { waitUntil: 'domcontentloaded' });
    // Interstitial body markers
    await expect(page.locator('text=/redirecting/i')).toBeVisible({ timeout: 2000 });
    await expect(page.locator('button.react-btn').first()).toBeVisible();
    // Auto-redirect to destination within ~3s
    await page.waitForURL(/example\.com\/interstitial-test/, { timeout: 5000 });
  });

  test('tapping a reaction increments its visible count and disables the button', async ({ page }) => {
    const auth = await signupLocalStorageAuth(page);
    const link = await createLinkViaApi(page, auth.token, 'https://example.com/reaction-test');
    const encoded = encodeURIComponent(link.emoji_code);
    await skipIfRedirectRateLimited(page, encoded);
    // Block the auto-redirect script's destination so the page stays on the
    // interstitial long enough to interact. We block the destination origin
    // entirely — window.location.replace fires but the navigation hangs.
    await page.route('https://example.com/**', (route) => route.abort('aborted'));
    await page.goto(`${BASE_URL}/${encoded}`, { waitUntil: 'domcontentloaded' });
    const fireBtn = page.locator('button.react-btn[data-emoji="🔥"]');
    await expect(fireBtn).toBeVisible({ timeout: 2000 });
    const before = (await fireBtn.locator('.count').innerText()).trim();
    await fireBtn.click();
    // Visible count flips from 0 → 1 immediately on click (DOM-side feedback)
    await expect(fireBtn.locator('.count')).not.toHaveText(before);
    await expect(fireBtn).toHaveText(/1/);
    await expect(fireBtn).toBeDisabled();
  });
});

test.describe('v2: Public link page (F7)', () => {
  test('/p/{emoji} shows destination, creator, and visit affordance', async ({ page }) => {
    const auth = await signupLocalStorageAuth(page);
    const link = await createLinkViaApi(page, auth.token, 'https://example.com/public-page');
    await page.goto(`${BASE_URL}/p/${encodeURIComponent(link.emoji_code)}`);
    await expect(page.locator(`text=${link.emoji_code}`).first()).toBeVisible();
    await expect(page.locator('text=example.com').first()).toBeVisible();
    // Visit affordance: button or anchor pointing to the destination URL
    const visit = page
      .locator('a[href*="example.com/public-page"], button:has-text("Visit")')
      .first();
    await expect(visit).toBeVisible();
  });
});

test.describe('v2: Share card download (F6)', () => {
  test('Download PNG button triggers a file download', async ({ page }) => {
    await signupRouteAuth(page);
    await createOnLandingViaUI(page, 'https://example.com/download');
    await page.getByTestId('landing-share-btn').click();
    await expect(page.getByTestId('share-card-modal')).toBeVisible();
    const downloadPromise = page.waitForEvent('download', { timeout: 15000 });
    await page.getByTestId('share-download-png').click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toMatch(/\.png$/);
  });
});
