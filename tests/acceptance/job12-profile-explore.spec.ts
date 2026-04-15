import { test, expect, Page } from '@playwright/test';

// Layer 2 exploratory E2E for job-12 (profile-settings-and-public-profile).
// These tests drive the live stack through the real UI and
// assert the behavior described in the job scope + spec §F8/§F9.
//
// They deliberately use the data-testid attributes that the current
// implementation exposes — the older emojink-v2-frontend.spec.ts uses
// `input[name=...]` selectors that never matched the actual DOM.

const BASE_URL = process.env.BASE_URL ?? 'http://localhost:8080';

async function signupAndLogin(page: Page): Promise<{ email: string }> {
  const email = `j12-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@test.com`;
  const password = 'testpass123';
  // Register + login via the API and seed the token into localStorage so
  // the frontend auth context picks it up on next navigation. This mirrors
  // what other acceptance specs do and avoids dependency on unrelated
  // signup redirect quirks.
  const api = page.context().request;
  const reg = await api.post(`${BASE_URL}/api/auth/register`, {
    data: { email, password },
  });
  expect(reg.ok()).toBeTruthy();
  const login = await api.post(`${BASE_URL}/api/auth/login`, {
    data: { email, password },
  });
  expect(login.ok()).toBeTruthy();
  const body = await login.json();
  const token = body?.data?.access_token ?? body?.access_token;
  const user = body?.data?.user ?? body?.user;
  expect(token).toBeTruthy();
  expect(user).toBeTruthy();
  await page.goto(`${BASE_URL}/`);
  await page.evaluate(
    ({ t, u }) => {
      localStorage.setItem('emojink_token', t);
      localStorage.setItem('emojink_user', JSON.stringify(u));
      // Skip the UsernameClaimGate modal so it doesn't overlay the
      // settings page in tests that don't explicitly exercise the modal.
      sessionStorage.setItem('emojink_username_claim_skip', '1');
    },
    { t: token, u: user },
  );
  return { email };
}

test.describe('job-12 · profile settings + public profile + claim modal', () => {
  test('claim modal appears for a fresh user and dismisses via Maybe later', async ({ page }) => {
    await signupAndLogin(page);
    await page.evaluate(() => sessionStorage.removeItem('emojink_username_claim_skip'));
    await page.goto(`${BASE_URL}/dashboard`);
    const modal = page.getByTestId('username-claim-modal');
    await expect(modal).toBeVisible({ timeout: 5000 });
    await page.getByTestId('claim-dismiss-button').click();
    await expect(modal).toBeHidden();
  });

  test('claim modal: claiming a username updates profile and closes modal', async ({ page }) => {
    await signupAndLogin(page);
    await page.evaluate(() => sessionStorage.removeItem('emojink_username_claim_skip'));
    const username = `claim${Date.now()}`.slice(0, 15);
    await page.goto(`${BASE_URL}/dashboard`);
    await expect(page.getByTestId('username-claim-modal')).toBeVisible({ timeout: 5000 });
    await page.getByTestId('claim-username-input').fill(username);
    await page.getByTestId('claim-submit-button').click();
    await expect(page.getByTestId('username-claim-modal')).toBeHidden({ timeout: 5000 });

    // Public profile is reachable at /@username
    await page.goto(`${BASE_URL}/@${username}`);
    await expect(page.getByTestId('public-profile-page')).toBeVisible();
    await expect(page.getByTestId('profile-username')).toHaveText(`@${username}`);
  });

  test('settings page: PATCH display_name + bio + avatar + toggles persists', async ({ page }) => {
    await signupAndLogin(page);
    const username = `set${Date.now()}`.slice(0, 15);
    await page.goto(`${BASE_URL}/profile/settings`);
    await expect(page.getByTestId('profile-settings-page')).toBeVisible();

    // Pick avatar pizza
    await page.getByTestId('avatar-option-🍕').click();

    // Username
    await page.getByTestId('username-input').fill(username);
    // Wait for debounce + availability check
    await expect(page.getByTestId('username-availability')).toContainText('Available', { timeout: 3000 });

    // Display name + bio
    await page.getByTestId('display-name-input').fill('Jamie Pizza');
    await page.getByTestId('bio-input').fill('Pizza is the best food.');

    // Toggle public (already true) — flip to private then back to public to exercise toggle
    const toggle = page.getByTestId('public-toggle');
    await toggle.click(); // -> private
    await expect(toggle).toHaveAttribute('aria-checked', 'false');
    await toggle.click(); // -> public
    await expect(toggle).toHaveAttribute('aria-checked', 'true');

    // Default selects
    await page.getByTestId('default-expiration').selectOption('24h');
    await page.getByTestId('default-emoji-length').selectOption('3');

    await page.getByTestId('save-button').click();
    // Toast confirmation
    await expect(page.locator('text=/saved/i')).toBeVisible({ timeout: 5000 });

    // Verify via public profile
    await page.goto(`${BASE_URL}/@${username}`);
    await expect(page.getByTestId('public-profile-page')).toBeVisible();
    await expect(page.getByTestId('profile-username')).toHaveText(`@${username}`);
    await expect(page.getByTestId('profile-display-name')).toHaveText('Jamie Pizza');
    await expect(page.getByTestId('profile-bio')).toContainText('Pizza is the best food.');
    await expect(page.getByTestId('profile-avatar')).toContainText('🍕');
    await expect(page.getByTestId('badge-grid')).toBeVisible();
  });

  test('settings page: bio counter + 280 limit shows over-limit state', async ({ page }) => {
    await signupAndLogin(page);
    await page.goto(`${BASE_URL}/profile/settings`);
    await expect(page.getByTestId('profile-settings-page')).toBeVisible();
    const bio = page.getByTestId('bio-input');
    // textarea maxLength is 400 but UI flags >280 as over-limit
    await bio.fill('x'.repeat(285));
    await expect(page.getByTestId('bio-counter')).toContainText('285/280');
    // Save should be disabled (over limit)
    await expect(page.getByTestId('save-button')).toBeDisabled();
  });

  test('settings page: username conflict surfaces an error', async ({ page }) => {
    await signupAndLogin(page);
    // Claim a unique username on user A
    const taken = `taken${Date.now()}`.slice(0, 15);
    await page.goto(`${BASE_URL}/profile/settings`);
    await page.getByTestId('username-input').fill(taken);
    await expect(page.getByTestId('username-availability')).toContainText('Available', { timeout: 3000 });
    await page.getByTestId('save-button').click();
    await expect(page.locator('text=/saved/i')).toBeVisible({ timeout: 5000 });

    // New user B tries the same username
    // Clear auth storage and register a fresh user for user B
    await page.evaluate(() => {
      localStorage.removeItem('emojink_token');
      localStorage.removeItem('emojink_user');
    });
    await signupAndLogin(page);
    await page.goto(`${BASE_URL}/profile/settings`);
    await page.getByTestId('username-input').fill(taken);
    // Should show taken
    await expect(page.getByTestId('username-availability')).toContainText('taken', { timeout: 3000 });
  });

  test('public profile: 404 fallback for nonexistent username', async ({ page }) => {
    await page.goto(`${BASE_URL}/@nonexistent-user-${Date.now()}`);
    await expect(page.getByTestId('public-profile-not-found')).toBeVisible();
  });

  test('public profile: private profile returns 404 fallback', async ({ page }) => {
    await signupAndLogin(page);
    const username = `priv${Date.now()}`.slice(0, 15);
    await page.goto(`${BASE_URL}/profile/settings`);
    await page.getByTestId('username-input').fill(username);
    await expect(page.getByTestId('username-availability')).toContainText('Available', { timeout: 3000 });
    // Flip public OFF
    await page.getByTestId('public-toggle').click();
    await expect(page.getByTestId('public-toggle')).toHaveAttribute('aria-checked', 'false');
    await page.getByTestId('save-button').click();
    await expect(page.locator('text=/saved/i')).toBeVisible({ timeout: 5000 });

    await page.goto(`${BASE_URL}/@${username}`);
    await expect(page.getByTestId('public-profile-not-found')).toBeVisible();
  });

  test('App.tsx route: /profile/settings is protected (redirects unauthed user)', async ({ page }) => {
    // No token set — expect redirect to /login
    await page.goto(`${BASE_URL}/`);
    await page.evaluate(() => {
      localStorage.removeItem('emojink_token');
      localStorage.removeItem('emojink_user');
    });
    await page.goto(`${BASE_URL}/profile/settings`);
    await expect(page).toHaveURL(/\/login/);
  });
});
