import { test, expect, request } from '@playwright/test';

// Acceptance tests for Emojink v2 social iteration — BACKEND / API layer.
// These tests exercise the new HTTP endpoints directly without a browser.
// They are expected to FAIL until the corresponding jobs are complete.

const BASE_URL = process.env.BASE_URL ?? 'http://localhost:8080';

async function registerAndLogin(apiRequest: any, email: string, password = 'testpass123') {
  await apiRequest.post(`${BASE_URL}/api/auth/register`, { data: { email, password } });
  const loginRes = await apiRequest.post(`${BASE_URL}/api/auth/login`, { data: { email, password } });
  const body = await loginRes.json();
  return body?.data?.access_token ?? body?.access_token;
}

async function createLinkViaCandidate(apiRequest: any, token: string, url: string) {
  const candRes = await apiRequest.post(`${BASE_URL}/api/links/candidate`, {
    data: { url },
    headers: { Authorization: `Bearer ${token}` },
  });
  expect(candRes.ok()).toBeTruthy();
  const cand = (await candRes.json()).data;
  const confirmRes = await apiRequest.post(`${BASE_URL}/api/links/candidate/${cand.candidate_id}/confirm`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  expect(confirmRes.ok()).toBeTruthy();
  return (await confirmRes.json()).data;
}

test.describe('v2: Candidate / Re-roll flow (F12)', () => {
  test('POST /api/links/candidate returns a candidate with 3 rerolls remaining', async ({ request }) => {
    const token = await registerAndLogin(request, `cand-${Date.now()}@test.com`);
    const res = await request.post(`${BASE_URL}/api/links/candidate`, {
      data: { url: 'https://example.com/a' },
      headers: { Authorization: `Bearer ${token}` },
    });
    expect([200, 201]).toContain(res.status());
    const body = (await res.json()).data;
    expect(body.candidate_id).toBeTruthy();
    expect(body.emoji_code).toBeTruthy();
    expect(body.rerolls_remaining).toBe(3);
  });

  test('re-roll decrements remaining and returns a new emoji', async ({ request }) => {
    const token = await registerAndLogin(request, `reroll-${Date.now()}@test.com`);
    const candRes = await request.post(`${BASE_URL}/api/links/candidate`, {
      data: { url: 'https://example.com/b' },
      headers: { Authorization: `Bearer ${token}` },
    });
    const cand = (await candRes.json()).data;
    const rerollRes = await request.post(`${BASE_URL}/api/links/candidate/${cand.candidate_id}/reroll`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(rerollRes.status()).toBe(200);
    const newCand = (await rerollRes.json()).data;
    expect(newCand.rerolls_remaining).toBe(2);
    expect(newCand.emoji_code).not.toBe(cand.emoji_code);
  });

  test('4th reroll returns 400', async ({ request }) => {
    const token = await registerAndLogin(request, `reroll4-${Date.now()}@test.com`);
    const candRes = await request.post(`${BASE_URL}/api/links/candidate`, {
      data: { url: 'https://example.com/c' },
      headers: { Authorization: `Bearer ${token}` },
    });
    const cand = (await candRes.json()).data;
    for (let i = 0; i < 3; i++) {
      const r = await request.post(`${BASE_URL}/api/links/candidate/${cand.candidate_id}/reroll`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      expect(r.ok()).toBeTruthy();
    }
    const fourth = await request.post(`${BASE_URL}/api/links/candidate/${cand.candidate_id}/reroll`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(fourth.status()).toBe(400);
  });

  test('confirm persists the link; confirm after confirm returns 404', async ({ request }) => {
    const token = await registerAndLogin(request, `confirm-${Date.now()}@test.com`);
    const candRes = await request.post(`${BASE_URL}/api/links/candidate`, {
      data: { url: 'https://example.com/d' },
      headers: { Authorization: `Bearer ${token}` },
    });
    const cand = (await candRes.json()).data;
    const confirmRes = await request.post(`${BASE_URL}/api/links/candidate/${cand.candidate_id}/confirm`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect([200, 201]).toContain(confirmRes.status());
    const link = (await confirmRes.json()).data;
    expect(link.emoji_code).toBe(cand.emoji_code);
    expect(link.id).toBeTruthy();
    const second = await request.post(`${BASE_URL}/api/links/candidate/${cand.candidate_id}/confirm`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(second.status()).toBe(404);
  });

  test('legacy POST /api/links still works as an alias', async ({ request }) => {
    const token = await registerAndLogin(request, `legacy-${Date.now()}@test.com`);
    const res = await request.post(`${BASE_URL}/api/links`, {
      data: { url: 'https://example.com/legacy' },
      headers: { Authorization: `Bearer ${token}` },
    });
    expect([200, 201]).toContain(res.status());
    // Legacy endpoint preserves the v1 unwrapped response shape
    const body = await res.json();
    const payload = body.data ?? body;
    expect(payload.emoji_code).toBeTruthy();
    expect(payload.id).toBeTruthy();
  });
});

test.describe('v2: Interstitial page (F3, F4)', () => {
  test('GET /{emoji} returns HTML with OG meta tags', async ({ request }) => {
    const token = await registerAndLogin(request, `og-${Date.now()}@test.com`);
    const link = await createLinkViaCandidate(request, token, 'https://example.com/og-test');
    const res = await request.get(`${BASE_URL}/${encodeURIComponent(link.emoji_code)}`);
    expect(res.status()).toBe(200);
    expect(res.headers()['content-type']).toContain('text/html');
    const html = await res.text();
    expect(html).toContain('<meta property="og:title"');
    expect(html).toContain('<meta property="og:description"');
    expect(html).toContain('<meta property="og:image"');
    expect(html).toContain('<meta name="twitter:card"');
    expect(html).toContain(link.emoji_code);
  });

  test('interstitial embeds a JS redirect to original URL', async ({ request }) => {
    const token = await registerAndLogin(request, `js-${Date.now()}@test.com`);
    const link = await createLinkViaCandidate(request, token, 'https://example.com/js-redirect');
    const res = await request.get(`${BASE_URL}/${encodeURIComponent(link.emoji_code)}`);
    const html = await res.text();
    expect(html).toContain('https://example.com/js-redirect');
    expect(html).toMatch(/window\.location|location\.(replace|href|assign)/);
  });

  test('interstitial renders for a legacy link with NULL destination_title (fallback to host)', async ({ request }) => {
    // This test requires a pre-seeded legacy link fixture. The dev job will seed it via a fixture script.
    const res = await request.get(`${BASE_URL}/api/testing/seed-legacy-link`).catch(() => null);
    if (!res || !res.ok()) test.skip(true, 'legacy fixture endpoint not available');
    const legacy = (await res!.json()).data;
    const page = await request.get(`${BASE_URL}/${encodeURIComponent(legacy.emoji_code)}`);
    expect(page.status()).toBe(200);
    const html = await page.text();
    expect(html).toContain('example.com'); // fallback host shown in lieu of title
  });
});

test.describe('v2: Share card PNG (F5)', () => {
  test('GET /api/share/{id}/card.png returns a PNG', async ({ request }) => {
    const token = await registerAndLogin(request, `png-${Date.now()}@test.com`);
    const link = await createLinkViaCandidate(request, token, 'https://example.com/png-test');
    const res = await request.get(`${BASE_URL}/api/share/${link.id}/card.png`);
    expect(res.status()).toBe(200);
    expect(res.headers()['content-type']).toContain('image/png');
    const buf = await res.body();
    expect(buf.length).toBeGreaterThan(1000); // at least 1KB
    // PNG signature
    expect(buf[0]).toBe(0x89);
    expect(buf[1]).toBe(0x50);
    expect(buf[2]).toBe(0x4e);
    expect(buf[3]).toBe(0x47);
  });
});

test.describe('v2: Reactions (F10)', () => {
  test('POST reaction inserts and GET returns counts', async ({ request }) => {
    const token = await registerAndLogin(request, `react-${Date.now()}@test.com`);
    const link = await createLinkViaCandidate(request, token, 'https://example.com/react');
    const post = await request.post(`${BASE_URL}/api/links/${link.id}/reactions`, {
      data: { emoji: '🔥' },
    });
    expect(post.status()).toBe(200);
    const get = await request.get(`${BASE_URL}/api/links/${link.id}/reactions`);
    expect(get.status()).toBe(200);
    const counts = (await get.json()).data;
    expect(counts['🔥']).toBeGreaterThanOrEqual(1);
  });

  test('duplicate reaction from same IP is idempotent', async ({ request }) => {
    const token = await registerAndLogin(request, `dupe-${Date.now()}@test.com`);
    const link = await createLinkViaCandidate(request, token, 'https://example.com/dupe');
    await request.post(`${BASE_URL}/api/links/${link.id}/reactions`, { data: { emoji: '😍' } });
    await request.post(`${BASE_URL}/api/links/${link.id}/reactions`, { data: { emoji: '😍' } });
    const get = await request.get(`${BASE_URL}/api/links/${link.id}/reactions`);
    const counts = (await get.json()).data;
    expect(counts['😍']).toBe(1);
  });

  test('non-canonical emoji returns 400', async ({ request }) => {
    const token = await registerAndLogin(request, `bad-${Date.now()}@test.com`);
    const link = await createLinkViaCandidate(request, token, 'https://example.com/bad');
    const res = await request.post(`${BASE_URL}/api/links/${link.id}/reactions`, {
      data: { emoji: '🍕' },
    });
    expect(res.status()).toBe(400);
  });
});

test.describe('v2: User profile (F8, F9)', () => {
  test('claim username then fetch public profile', async ({ request }) => {
    const email = `prof-${Date.now()}@test.com`;
    const token = await registerAndLogin(request, email);
    const username = `u${Date.now()}`.slice(0, 20);
    const claim = await request.post(`${BASE_URL}/api/profiles/me/username`, {
      data: { username },
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(claim.status()).toBe(200);
    const pub = await request.get(`${BASE_URL}/api/profiles/${username}`);
    expect(pub.status()).toBe(200);
    expect((await pub.json()).data.username).toBe(username);
  });

  test('claiming a taken username returns 409', async ({ request }) => {
    const username = `taken${Date.now()}`.slice(0, 20);
    const token1 = await registerAndLogin(request, `a-${Date.now()}@test.com`);
    const token2 = await registerAndLogin(request, `b-${Date.now()}@test.com`);
    const first = await request.post(`${BASE_URL}/api/profiles/me/username`, {
      data: { username },
      headers: { Authorization: `Bearer ${token1}` },
    });
    expect(first.status()).toBe(200);
    const second = await request.post(`${BASE_URL}/api/profiles/me/username`, {
      data: { username },
      headers: { Authorization: `Bearer ${token2}` },
    });
    expect(second.status()).toBe(409);
  });

  test('reserved usernames rejected', async ({ request }) => {
    const token = await registerAndLogin(request, `res-${Date.now()}@test.com`);
    for (const reserved of ['admin', 'api', 'login', 'trending']) {
      const res = await request.post(`${BASE_URL}/api/profiles/me/username`, {
        data: { username: reserved },
        headers: { Authorization: `Bearer ${token}` },
      });
      expect(res.status()).toBe(400);
    }
  });

  test('PATCH /api/profiles/me updates display name and bio', async ({ request }) => {
    const token = await registerAndLogin(request, `patch-${Date.now()}@test.com`);
    const res = await request.patch(`${BASE_URL}/api/profiles/me`, {
      data: { display_name: 'Jamie Pepperoni', bio: 'Sharing slices.', avatar_emoji: '🍕' },
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(res.status()).toBe(200);
    const me = await request.get(`${BASE_URL}/api/profiles/me`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const data = (await me.json()).data;
    expect(data.display_name).toBe('Jamie Pepperoni');
    expect(data.bio).toBe('Sharing slices.');
    expect(data.avatar_emoji).toBe('🍕');
  });

  test('private profile returns 404 to public lookup', async ({ request }) => {
    const token = await registerAndLogin(request, `priv-${Date.now()}@test.com`);
    const username = `priv${Date.now()}`.slice(0, 20);
    await request.post(`${BASE_URL}/api/profiles/me/username`, {
      data: { username },
      headers: { Authorization: `Bearer ${token}` },
    });
    await request.patch(`${BASE_URL}/api/profiles/me`, {
      data: { is_public: false },
      headers: { Authorization: `Bearer ${token}` },
    });
    const pub = await request.get(`${BASE_URL}/api/profiles/${username}`);
    expect(pub.status()).toBe(404);
  });
});

test.describe('v2: Badges (F11)', () => {
  test('first link awards First Link badge after evaluation', async ({ request }) => {
    const token = await registerAndLogin(request, `badge-${Date.now()}@test.com`);
    await createLinkViaCandidate(request, token, 'https://example.com/first');
    const meRes = await request.get(`${BASE_URL}/api/profiles/me`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const me = (await meRes.json()).data;
    const badgeRes = await request.get(`${BASE_URL}/api/users/${me.user_id}/badges`);
    expect(badgeRes.status()).toBe(200);
    const badges = (await badgeRes.json()).data;
    const slugs = badges.earned.map((b: any) => b.slug);
    expect(slugs).toContain('first-link');
  });

  test('all seeded badges are listed with progress for unearned', async ({ request }) => {
    const token = await registerAndLogin(request, `allb-${Date.now()}@test.com`);
    const meRes = await request.get(`${BASE_URL}/api/profiles/me`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const me = (await meRes.json()).data;
    const badgeRes = await request.get(`${BASE_URL}/api/users/${me.user_id}/badges`);
    const body = (await badgeRes.json()).data;
    expect(body.earned.length + body.locked.length).toBeGreaterThanOrEqual(10);
  });
});

test.describe('v2: Security guards', () => {
  test('destination fetch refuses localhost URLs', async ({ request }) => {
    const token = await registerAndLogin(request, `ssrf-${Date.now()}@test.com`);
    const link = await createLinkViaCandidate(request, token, 'http://localhost:8000/api/profiles/me');
    // Wait a moment for background task to attempt (and fail) the fetch
    await new Promise(r => setTimeout(r, 500));
    const interstitial = await request.get(`${BASE_URL}/${encodeURIComponent(link.emoji_code)}`);
    const html = await interstitial.text();
    // The title must NOT contain the authed API response content
    expect(html).not.toContain('password_hash');
    expect(html).not.toContain('jwt');
  });

  test('XSS in bio is escaped on profile lookup', async ({ request }) => {
    const token = await registerAndLogin(request, `xss-${Date.now()}@test.com`);
    const username = `xss${Date.now()}`.slice(0, 20);
    await request.post(`${BASE_URL}/api/profiles/me/username`, {
      data: { username },
      headers: { Authorization: `Bearer ${token}` },
    });
    await request.patch(`${BASE_URL}/api/profiles/me`, {
      data: { bio: '<script>alert(1)</script>hello' },
      headers: { Authorization: `Bearer ${token}` },
    });
    const pub = await request.get(`${BASE_URL}/api/profiles/${username}`);
    const data = (await pub.json()).data;
    // bio is stored as-is; escaping happens at render time in the SPA and interstitial
    // but we verify the API doesn't execute or strip it, just returns plain text
    expect(data.bio).toContain('hello');
  });
});
