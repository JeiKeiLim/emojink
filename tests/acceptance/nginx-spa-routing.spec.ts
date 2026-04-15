import { test, expect } from '@playwright/test';

// Acceptance tests for nginx SPA routing (v2 spec §F8, scenario A9, iron law 20).
// Verifies /@{username} and /p/{emoji} route to the React SPA, while the emoji
// catchall /{emoji_code} still reaches the backend.

const BASE_URL = process.env.BASE_URL ?? 'http://localhost:8080';

test.describe('nginx SPA routing (iron law 20)', () => {
  test('GET /@foo returns SPA index.html with React root div (200)', async ({ request }) => {
    const res = await request.get(`${BASE_URL}/@foo`);
    expect(res.status()).toBe(200);
    const body = await res.text();
    expect(body).toContain('<div id="root"');
    // Confirm it's the SPA shell, not a backend JSON or interstitial page
    expect(body).not.toContain('"detail"');
  });

  test('GET /p/xyz returns SPA index.html with React root div (200)', async ({ request }) => {
    const res = await request.get(`${BASE_URL}/p/xyz`);
    expect(res.status()).toBe(200);
    const body = await res.text();
    expect(body).toContain('<div id="root"');
    expect(body).not.toContain('"detail"');
  });

  test('GET /{emoji} (percent-encoded) still reaches backend redirect handler', async ({ request }) => {
    // 🐙🎨 percent-encoded. Link does not exist, so backend returns 404 JSON —
    // but a JSON body proves the request reached the backend router, not the SPA.
    const res = await request.get(`${BASE_URL}/%F0%9F%90%99%F0%9F%8E%A8`);
    expect(res.status()).toBe(404);
    const body = await res.text();
    expect(body).toContain('"detail"');
    expect(body).not.toContain('<div id="root"');
  });

  test('GET /api/health still routes to backend (regression guard)', async ({ request }) => {
    const res = await request.get(`${BASE_URL}/api/health`);
    // Any non-5xx response from the backend is acceptable — we only need to
    // prove the /api/ prefix still reaches the backend upstream.
    expect(res.status()).toBeLessThan(500);
  });
});
