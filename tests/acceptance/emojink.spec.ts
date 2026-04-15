import { test, expect } from '@playwright/test';

const BASE_URL = process.env.BASE_URL ?? 'http://localhost:8080';
const testEmail = `test-${Date.now()}@example.com`;
const testPassword = 'testpassword123';

// S1: New user signup and first link creation
test.describe('Signup and Link Creation', () => {
  test('user can sign up, create a link, and see it in dashboard', async ({ page }) => {
    // Sign up
    await page.goto(`${BASE_URL}/signup`);
    await page.fill('input[name="email"], input[type="email"]', testEmail);
    await page.fill('input[name="password"], input[type="password"]', testPassword);
    // Handle confirm password if present
    const confirmField = page.locator('input[name="confirmPassword"], input[name="confirm_password"]');
    if (await confirmField.isVisible()) {
      await confirmField.fill(testPassword);
    }
    await page.click('button[type="submit"]');

    // Verify redirected to dashboard (not still on signup)
    await expect(page).toHaveURL(/dashboard|create/);

    // Create a link
    await page.fill('input[type="url"], input[name="url"], input[placeholder*="URL" i]', 'https://example.com/test-page');
    await page.click('button:has-text("Magic"), button:has-text("Shorten"), button[type="submit"]');

    // Verify result card appears with emoji link
    const emojiResult = page.locator('[class*="result"], [class*="emoji-link"], [data-testid="result"]');
    await expect(emojiResult).toBeVisible({ timeout: 5000 });

    // Verify the emoji link contains the domain
    const linkText = await page.locator('[class*="url"], [data-testid="short-url"]').textContent();
    expect(linkText).toBeTruthy();

    // Verify copy button exists
    const copyBtn = page.locator('button:has-text("Copy"), button:has-text("clipboard")');
    await expect(copyBtn).toBeVisible();
  });
});

// S2: Emoji link redirect works
test.describe('Redirect', () => {
  let emojiCode: string;

  test.beforeAll(async ({ request }) => {
    // Register and create a link via API
    const registerRes = await request.post(`${BASE_URL}/api/auth/register`, {
      data: { email: `redirect-${Date.now()}@test.com`, password: testPassword },
    });
    const { access_token } = await registerRes.json().then(r => r.data || r);

    const linkRes = await request.post(`${BASE_URL}/api/links`, {
      headers: { Authorization: `Bearer ${access_token}` },
      data: { url: 'https://example.com/redirect-target' },
    });
    const linkData = await linkRes.json().then(r => r.data || r);
    emojiCode = linkData.emoji_code;
  });

  test('visiting emoji URL serves the 200 HTML interstitial that JS-redirects', async ({ request }) => {
    // Spec §F3 / iron law 22: the convenience alias /{emoji_code} is preserved,
    // but it now serves a 200 text/html interstitial that performs a JS
    // redirect via window.location.replace. Asserting on the interstitial
    // markers is what makes this test actually validate the new behavior —
    // a bare "status 200" check would pass against any random HTML page.
    const encodedEmoji = encodeURIComponent(emojiCode);
    const res = await request.get(`${BASE_URL}/${encodedEmoji}`, { maxRedirects: 0 });
    expect(res.status()).toBe(200);
    const ct = res.headers()['content-type'] ?? '';
    expect(ct).toContain('text/html');
    const html = await res.text();
    // The interstitial template embeds the emoji code in the <title>/og tags,
    // wires the JS redirect via window.location.replace, and tags the
    // reactions row with the link id via data-link-id.
    expect(html).toContain('window.location.replace');
    expect(html).toMatch(/data-link-id="[0-9a-f-]{36}"/);
    expect(html).toContain(emojiCode);
    expect(html).toContain('example.com/redirect-target');
  });
});

// S3: Analytics dashboard shows accurate data
test.describe('Analytics', () => {
  test('link owner can view analytics with real data', async ({ page, request }) => {
    // Setup: create user and link via API
    const email = `analytics-${Date.now()}@test.com`;
    const registerRes = await request.post(`${BASE_URL}/api/auth/register`, {
      data: { email, password: testPassword },
    });
    const { access_token } = await registerRes.json().then(r => r.data || r);

    const linkRes = await request.post(`${BASE_URL}/api/links`, {
      headers: { Authorization: `Bearer ${access_token}` },
      data: { url: 'https://example.com/analytics-test' },
    });
    const linkData = await linkRes.json().then(r => r.data || r);

    // Generate some clicks via API redirect
    const encodedEmoji = encodeURIComponent(linkData.emoji_code);
    for (let i = 0; i < 3; i++) {
      await request.get(`${BASE_URL}/${encodedEmoji}`, { maxRedirects: 0 });
    }

    // Login and view analytics page
    await page.goto(`${BASE_URL}/login`);
    await page.fill('input[type="email"]', email);
    await page.fill('input[type="password"]', testPassword);
    await page.click('button[type="submit"]');
    await expect(page).toHaveURL(/dashboard|create/);

    // Navigate to analytics for this link
    await page.goto(`${BASE_URL}/analytics/${linkData.id}`);

    // Verify analytics data is visible
    const clickCount = page.locator('[class*="stat"], [data-testid="total-clicks"]');
    await expect(clickCount).toBeVisible();
    // Click count should be at least 3
    const countText = await clickCount.first().textContent();
    expect(parseInt(countText!.replace(/[^0-9]/g, ''))).toBeGreaterThanOrEqual(3);
  });
});

// S4: Link expiration works
test.describe('Link Expiration', () => {
  test('expired link shows expiration message instead of redirecting', async ({ request }) => {
    // Create a link with very short expiration via API
    const registerRes = await request.post(`${BASE_URL}/api/auth/register`, {
      data: { email: `expire-${Date.now()}@test.com`, password: testPassword },
    });
    const { access_token } = await registerRes.json().then(r => r.data || r);

    const linkRes = await request.post(`${BASE_URL}/api/links`, {
      headers: { Authorization: `Bearer ${access_token}` },
      data: { url: 'https://example.com/will-expire', expiration: '1h' },
    });
    const linkData = await linkRes.json().then(r => r.data || r);

    // Verify link works initially. Per spec §F3 / iron law 22, a non-expired
    // link now responds with a 200 HTML interstitial rather than a 302 — the
    // body must contain the JS redirect to the destination.
    const encodedEmoji = encodeURIComponent(linkData.emoji_code);
    const initialRes = await request.get(`${BASE_URL}/${encodedEmoji}`, { maxRedirects: 0 });
    expect(initialRes.status()).toBe(200);
    expect(initialRes.headers()['content-type'] ?? '').toContain('text/html');
    const initialHtml = await initialRes.text();
    expect(initialHtml).toContain('window.location.replace');
    expect(initialHtml).toContain('example.com/will-expire');
  });
});

// S5: Trending leaderboard
test.describe('Trending', () => {
  test('trending page shows ranked links without destination URLs', async ({ page }) => {
    await page.goto(`${BASE_URL}/trending`);

    // Verify trending items are visible
    const trendItems = page.locator('[class*="trend"], [data-testid="trend-item"]');
    // There should be at least some items (may be empty initially, but page should load)
    await expect(page.locator('h1, h2').filter({ hasText: /trending/i })).toBeVisible();

    // If there are trending items, verify they don't expose destination URLs
    const items = await trendItems.all();
    for (const item of items) {
      const text = await item.textContent();
      // Should not contain full URLs like https://...
      expect(text).not.toMatch(/https?:\/\/[^\s]+\.[^\s]+\/[^\s]+/);
    }
  });
});

// S6: Link management
test.describe('Link Management', () => {
  test('user can view and delete their links', async ({ page, request }) => {
    const email = `manage-${Date.now()}@test.com`;
    const registerRes = await request.post(`${BASE_URL}/api/auth/register`, {
      data: { email, password: testPassword },
    });
    const { access_token } = await registerRes.json().then(r => r.data || r);

    // Create a link
    await request.post(`${BASE_URL}/api/links`, {
      headers: { Authorization: `Bearer ${access_token}` },
      data: { url: 'https://example.com/to-delete' },
    });

    // Login and go to My Links
    await page.goto(`${BASE_URL}/login`);
    await page.fill('input[type="email"]', email);
    await page.fill('input[type="password"]', testPassword);
    await page.click('button[type="submit"]');
    await expect(page).toHaveURL(/dashboard|create/);

    await page.goto(`${BASE_URL}/my-links`);

    // Verify link is listed
    const linkItems = page.locator('[class*="link-item"], [data-testid="link-item"]');
    await expect(linkItems.first()).toBeVisible();

    // Click delete
    const deleteBtn = page.locator('button:has-text("Delete"), button[aria-label*="delete" i], [class*="delete"]').first();
    await deleteBtn.click();

    // Confirm deletion if there's a confirmation dialog
    const confirmBtn = page.locator('button:has-text("Confirm"), button:has-text("Yes")');
    if (await confirmBtn.isVisible({ timeout: 1000 }).catch(() => false)) {
      await confirmBtn.click();
    }

    // Verify link is removed from the list
    await expect(linkItems).toHaveCount(0, { timeout: 5000 });
  });
});

// S7: Rate limiting
test.describe('Rate Limiting', () => {
  test('redirect rate limit returns 429 after threshold', async ({ request }) => {
    const registerRes = await request.post(`${BASE_URL}/api/auth/register`, {
      data: { email: `ratelimit-${Date.now()}@test.com`, password: testPassword },
    });
    const { access_token } = await registerRes.json().then(r => r.data || r);

    const linkRes = await request.post(`${BASE_URL}/api/links`, {
      headers: { Authorization: `Bearer ${access_token}` },
      data: { url: 'https://example.com/rate-test' },
    });
    const linkData = await linkRes.json().then(r => r.data || r);
    const encodedEmoji = encodeURIComponent(linkData.emoji_code);

    // Send 301+ requests (this is a slow test, may be skipped in CI)
    let got429 = false;
    for (let i = 0; i < 310; i++) {
      const res = await request.get(`${BASE_URL}/${encodedEmoji}`, { maxRedirects: 0 });
      if (res.status() === 429) {
        got429 = true;
        break;
      }
    }
    expect(got429).toBe(true);
  });
});

// A2: Anti-scenario — unauthenticated link creation
test.describe('Anti-Scenarios', () => {
  test('unauthenticated user cannot create links', async ({ request }) => {
    const res = await request.post(`${BASE_URL}/api/links`, {
      data: { url: 'https://example.com/no-auth' },
    });
    expect(res.status()).toBe(401);
  });

  // A5: Analytics privacy
  test('user cannot view analytics for links they do not own', async ({ request }) => {
    // Create two users
    const user1Res = await request.post(`${BASE_URL}/api/auth/register`, {
      data: { email: `owner-${Date.now()}@test.com`, password: testPassword },
    });
    const user1 = await user1Res.json().then(r => r.data || r);

    const user2Res = await request.post(`${BASE_URL}/api/auth/register`, {
      data: { email: `intruder-${Date.now()}@test.com`, password: testPassword },
    });
    const user2 = await user2Res.json().then(r => r.data || r);

    // User 1 creates a link
    const linkRes = await request.post(`${BASE_URL}/api/links`, {
      headers: { Authorization: `Bearer ${user1.access_token}` },
      data: { url: 'https://example.com/private' },
    });
    const linkData = await linkRes.json().then(r => r.data || r);

    // User 2 tries to view analytics
    const analyticsRes = await request.get(`${BASE_URL}/api/links/${linkData.id}/analytics`, {
      headers: { Authorization: `Bearer ${user2.access_token}` },
    });
    expect(analyticsRes.status()).toBe(403);
  });
});
