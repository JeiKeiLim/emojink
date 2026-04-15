import { test, expect, type Page } from '@playwright/test';

// job-13 focused e2e: verifies ShareCardModal (F5/F6) on LandingPage (anonymous
// success screen) and PublicLinkPage (/p/:emoji). Uses UI to drive the
// candidate → confirm flow on the landing page.

const BASE_URL = process.env.BASE_URL ?? 'http://localhost:8080';

async function goHomeWithRouteAuth(page: Page) {
  // The candidate flow on LandingPage requires auth, but putting a token in
  // localStorage flips `/` to DashboardPage. Solution: register a user via
  // API, install a route handler that injects the Bearer header on every
  // /api/** call, and leave localStorage empty so LandingPage stays.
  const api = page.context().request;
  const email = `j13-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@test.com`;
  const reg = await api.post(`${BASE_URL}/api/auth/register`, {
    data: { email, password: 'testpass123' },
  });
  expect(reg.ok()).toBeTruthy();
  const body = await reg.json();
  const token: string = body.access_token ?? body.data?.access_token;
  expect(token).toBeTruthy();
  await page.route('**/api/**', async (route) => {
    const headers = { ...route.request().headers(), authorization: `Bearer ${token}` };
    await route.continue({ headers });
  });
  await page.goto(`${BASE_URL}/`);
  return { token, email };
}

async function createAndConfirm(page: Page, url: string) {
  // LandingPage candidate → keep flow. Selectors verified against
  // frontend/src/pages/LandingPage.tsx.
  await page.getByTestId('landing-url-input').fill(url);
  await page.getByTestId('landing-shorten-btn').click();
  await expect(page.getByTestId('candidate-preview')).toBeVisible({ timeout: 8000 });
  await page.getByTestId('candidate-keep-btn').click();
  await expect(page.getByTestId('confirmed-success')).toBeVisible({ timeout: 8000 });
}

test.describe('job-13 ShareCardModal live', () => {
  test('LandingPage: Share button opens modal with preview + download controls', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await goHomeWithRouteAuth(page);
    await createAndConfirm(page, 'https://en.wikipedia.org/wiki/Octopus');

    const shareBtn = page.locator('[data-testid="landing-share-btn"]');
    await expect(shareBtn).toBeVisible();
    await shareBtn.click();

    // Modal opens
    const modal = page.locator('[data-testid="share-card-modal"]');
    await expect(modal).toBeVisible({ timeout: 3000 });

    const preview = page.locator('[data-testid="share-card-preview"]');
    await expect(preview).toBeVisible();
    const src = await preview.getAttribute('src');
    expect(src).toMatch(/\/api\/share\/[0-9a-fA-F-]+\/card\.png/);

    // CopyButton present in modal
    await expect(modal.locator('[data-testid="copy-button"]').first()).toBeVisible();
    await expect(page.locator('[data-testid="share-download-png"]')).toBeVisible();
    await expect(page.locator('[data-testid="share-open-animated"]')).toBeVisible();

    await page.screenshot({ path: 'test-results/job13-01-landing-modal.png', fullPage: true });
  });

  test('LandingPage: Download PNG button triggers download', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await goHomeWithRouteAuth(page);
    await createAndConfirm(page, 'https://en.wikipedia.org/wiki/Squid');
    await page.locator('[data-testid="landing-share-btn"]').click();
    await expect(page.locator('[data-testid="share-card-modal"]')).toBeVisible();

    const downloadPromise = page.waitForEvent('download', { timeout: 15000 });
    await page.locator('[data-testid="share-download-png"]').click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toMatch(/.*-emojink\.png$/);
    await page.screenshot({ path: 'test-results/job13-02-png-downloaded.png', fullPage: true });
  });

  test('LandingPage: animated view renders canvas + record button, or fallback toast', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await goHomeWithRouteAuth(page);
    await createAndConfirm(page, 'https://en.wikipedia.org/wiki/Cuttlefish');
    await page.locator('[data-testid="landing-share-btn"]').click();
    await expect(page.locator('[data-testid="share-card-modal"]')).toBeVisible();

    await page.locator('[data-testid="share-open-animated"]').click();

    const supported = await page.evaluate(
      () =>
        typeof (globalThis as any).MediaRecorder !== 'undefined' &&
        typeof HTMLCanvasElement.prototype.captureStream === 'function',
    );
    if (supported) {
      await expect(page.locator('[data-testid="share-canvas"]')).toBeVisible();
      await expect(page.locator('[data-testid="share-record-webm"]')).toBeVisible();
      await page.locator('[data-testid="share-back-main"]').click();
      await expect(page.locator('[data-testid="share-download-png"]')).toBeVisible();
    } else {
      await expect(page.locator('[data-testid="toast"]')).toBeVisible({ timeout: 2000 });
      await expect(page.locator('[data-testid="share-canvas"]')).not.toBeVisible();
    }
    await page.screenshot({ path: 'test-results/job13-03-animated.png', fullPage: true });
  });

  test('PublicLinkPage: Share button opens modal', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    // Create a link anonymously via UI on the landing page so we have an emoji code
    await goHomeWithRouteAuth(page);
    await createAndConfirm(page, 'https://en.wikipedia.org/wiki/Nautilus');
    const emoji = await page.locator('[data-testid="confirmed-success"] .result-emoji').first().innerText();

    await page.goto(`${BASE_URL}/p/${encodeURIComponent(emoji)}`);
    // Look for any Share button on the public link page
    const shareBtn = page.locator('button:has-text("Share card"), button:has-text("Share")').first();
    await expect(shareBtn).toBeVisible({ timeout: 8000 });
    await shareBtn.click();

    await expect(page.locator('[data-testid="share-card-modal"]')).toBeVisible();
    await expect(page.locator('[data-testid="share-card-preview"]')).toBeVisible();
    await expect(page.locator('[data-testid="share-download-png"]')).toBeVisible();
    await page.screenshot({ path: 'test-results/job13-04-public-modal.png', fullPage: true });
  });

  test('modal closes via close button', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await goHomeWithRouteAuth(page);
    await createAndConfirm(page, 'https://en.wikipedia.org/wiki/Jellyfish');
    await page.locator('[data-testid="landing-share-btn"]').click();
    const modal = page.locator('[data-testid="share-card-modal"]');
    await expect(modal).toBeVisible();
    await page.locator('[data-testid="share-modal-close"]').click();
    await expect(modal).not.toBeVisible();
  });
});
