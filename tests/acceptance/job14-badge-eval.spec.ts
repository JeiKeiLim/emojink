import { test, expect, Page } from '@playwright/test';

const BASE_URL = process.env.BASE_URL ?? 'http://localhost:8080';

interface AuthInfo { email: string; userId: string; token: string }

async function signupAndLogin(page: Page): Promise<AuthInfo> {
  const email = `j14-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@test.com`;
  const password = 'testpass123';
  const api = page.context().request;
  const reg = await api.post(`${BASE_URL}/api/auth/register`, { data: { email, password } });
  expect(reg.ok()).toBeTruthy();
  const regBody = await reg.json();
  const token = regBody?.access_token ?? regBody?.data?.access_token;
  const user = regBody?.user ?? regBody?.data?.user;
  expect(token).toBeTruthy();
  await page.goto(`${BASE_URL}/`);
  await page.evaluate(({ t, u }) => {
    localStorage.setItem('emojink_token', t);
    localStorage.setItem('emojink_user', JSON.stringify(u));
    sessionStorage.setItem('emojink_username_claim_skip', '1');
  }, { t: token, u: user });
  return { email, userId: user?.id ?? '', token };
}

async function claimUsername(page: Page, token: string, username: string) {
  const api = page.context().request;
  const r = await api.post(`${BASE_URL}/api/profiles/me/username`, {
    data: { username },
    headers: { Authorization: `Bearer ${token}` },
  });
  expect(r.ok()).toBeTruthy();
}

test.describe('job-14 badge-grid-and-celebration live eval', () => {
  test('public profile renders BadgeGrid', async ({ page }) => {
    const { token } = await signupAndLogin(page);
    const username = `b14a${Math.random().toString(36).slice(2, 8)}`;
    await claimUsername(page, token, username);

    await page.goto(`${BASE_URL}/@${username}`);
    await expect(page.getByTestId('public-profile-page')).toBeVisible({ timeout: 5000 });
    const grid = page.getByTestId('badge-grid');
    await expect(grid).toBeVisible();
    const childCount = await grid.evaluate((el) => el.children.length);
    expect(childCount).toBeGreaterThanOrEqual(1);

    await page.screenshot({ path: 'test-results/job14-badge-grid-profile.png', fullPage: true });
  });

  test('badge tile tooltip on hover (if locked tiles present)', async ({ page }) => {
    const { token } = await signupAndLogin(page);
    const username = `b14b${Math.random().toString(36).slice(2, 8)}`;
    await claimUsername(page, token, username);

    await page.goto(`${BASE_URL}/@${username}`);
    await expect(page.getByTestId('public-profile-page')).toBeVisible({ timeout: 5000 });
    const grid = page.getByTestId('badge-grid');
    await expect(grid).toBeVisible();

    const lockedTiles = page.locator('[data-testid^="badge-locked-"]');
    const count = await lockedTiles.count();
    if (count > 0) {
      await lockedTiles.first().hover();
      await expect(page.getByTestId('badge-tooltip').first()).toBeVisible({ timeout: 2000 });
    }
  });

  test('badge unlock toast appears when /api/profiles/me returns newly_earned', async ({ page }) => {
    const auth = await signupAndLogin(page);

    await page.route('**/api/profiles/me', async (route) => {
      const res = await route.fetch();
      const original = await res.json().catch(() => ({}));
      const inner = original?.data ?? {};
      const mutated = {
        ...original,
        data: {
          ...inner,
          user_id: inner?.user_id ?? auth.userId,
          newly_earned: ['first_link'],
          badges: inner?.badges ?? [],
        },
      };
      await route.fulfill({
        status: res.status(),
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(mutated),
      });
    });

    await page.route('**/api/users/**/badges', async (route) => {
      await route.fulfill({
        status: 200,
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          data: {
            earned: [{
              slug: 'first_link',
              name: 'First Link',
              icon_emoji: '🎉',
              description: 'Created your first link',
            }],
            locked: [],
          },
          error: null,
        }),
      });
    });

    await page.goto(`${BASE_URL}/profile/settings`);

    const toast = page.getByTestId('badge-unlock-toast-first_link');
    await expect(toast).toBeVisible({ timeout: 5000 });
    await expect(toast).toContainText(/Badge unlocked/i);
    await expect(toast).toContainText('First Link');

    await page.screenshot({ path: 'test-results/job14-unlock-toast.png', fullPage: true });

    await expect(toast).toBeHidden({ timeout: 6500 });
  });

  test('GET /api/users/{id}/badges endpoint responds', async ({ page }) => {
    const auth = await signupAndLogin(page);
    const api = page.context().request;
    const res = await api.get(`${BASE_URL}/api/users/${auth.userId}/badges`, {
      headers: { Authorization: `Bearer ${auth.token}` },
    });
    expect(res.status()).toBeLessThan(500);
  });

  test('prefers-reduced-motion: toast exposes data-reduced-motion=true', async ({ browser }) => {
    const context = await browser.newContext({ reducedMotion: 'reduce' });
    const page = await context.newPage();
    const email = `j14rm-${Date.now()}@test.com`;
    const password = 'testpass123';
    const reg = await page.context().request.post(`${BASE_URL}/api/auth/register`, { data: { email, password } });
    const regBody = await reg.json();
    const token = regBody?.access_token ?? regBody?.data?.access_token;
    const user = regBody?.user ?? regBody?.data?.user;
    await page.goto(`${BASE_URL}/`);
    await page.evaluate(({ t, u }) => {
      localStorage.setItem('emojink_token', t);
      localStorage.setItem('emojink_user', JSON.stringify(u));
      sessionStorage.setItem('emojink_username_claim_skip', '1');
    }, { t: token, u: user });

    await page.route('**/api/profiles/me', async (route) => {
      const res = await route.fetch();
      const original = await res.json().catch(() => ({}));
      const inner = original?.data ?? {};
      const mutated = {
        ...original,
        data: { ...inner, user_id: inner?.user_id ?? user?.id, newly_earned: ['early_bird'], badges: [] },
      };
      await route.fulfill({
        status: res.status(),
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(mutated),
      });
    });

    await page.goto(`${BASE_URL}/profile/settings`);
    const toast = page.getByTestId('badge-unlock-toast-early_bird');
    await expect(toast).toBeVisible({ timeout: 5000 });
    const reduced = await toast.getAttribute('data-reduced-motion');
    expect(reduced).toBe('true');
    await context.close();
  });
});
