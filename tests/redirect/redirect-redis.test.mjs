import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';

const BASE_URL = 'http://localhost:8001';
const uniqueEmail = () => `test_${Date.now()}_${Math.random().toString(36).slice(2, 8)}@example.com`;

async function api(method, path, { body, token, redirect } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers['Authorization'] = `Bearer ${token}`;
  const opts = { method, headers };
  if (body) opts.body = JSON.stringify(body);
  if (redirect) opts.redirect = redirect;
  const res = await fetch(`${BASE_URL}${path}`, opts);
  const location = res.headers.get('location');
  const text = await res.text();
  let json;
  try { json = JSON.parse(text); } catch { json = text; }
  return { status: res.status, body: json, location, headers: res.headers };
}

async function registerAndGetToken(email, password = 'securepass123') {
  const { body } = await api('POST', '/api/auth/register', {
    body: { email, password },
  });
  return body.access_token;
}

async function createLink(token, url = 'https://example.com/test') {
  const { body } = await api('POST', '/api/links', { token, body: { url } });
  return body;
}

function redisGet(key) {
  try {
    const result = execSync(
      `docker compose exec -T redis redis-cli GET "${key}"`,
      { encoding: 'utf-8', timeout: 5000 }
    ).trim();
    return (result === '(nil)' || result === '') ? null : result;
  } catch {
    return null;
  }
}

function dbQuery(sql) {
  try {
    const result = execSync(
      `docker compose exec -T postgres psql -U emojink -d emojink -t -A -c "${sql}"`,
      { encoding: 'utf-8', timeout: 5000 }
    ).trim();
    return result;
  } catch {
    return null;
  }
}

// ============================================================
// Job-5: Redirect Engine + Redis Caching
// ============================================================

describe('Job-5: test_redirect_302', () => {
  it('GET /{emoji_code} returns 302 with Location header to original URL', async () => {
    const token = await registerAndGetToken(uniqueEmail());
    const originalUrl = 'https://example.com/redirect-302-test';
    const link = await createLink(token, originalUrl);

    const encodedEmoji = encodeURIComponent(link.emoji_code);
    const { status, location } = await api('GET', `/${encodedEmoji}`, { redirect: 'manual' });

    assert.equal(status, 302, `Expected 302, got ${status}`);
    assert.ok(location, 'Location header should be present');
    assert.ok(location.includes('example.com/redirect-302-test'), `Location should contain original URL, got ${location}`);
  });
});

describe('Job-5: test_redirect_404', () => {
  it('GET a non-existent emoji code returns 404', async () => {
    const fakeEmoji = encodeURIComponent('\u{1F984}\u{1F389}');
    const { status } = await api('GET', `/${fakeEmoji}`, { redirect: 'manual' });

    assert.equal(status, 404, `Expected 404 for non-existent emoji, got ${status}`);
  });
});

describe('Job-5: test_redirect_click_count', () => {
  it('click_count increments after multiple redirects', async () => {
    const token = await registerAndGetToken(uniqueEmail());
    const originalUrl = `https://example.com/click-count-${Date.now()}`;
    const link = await createLink(token, originalUrl);
    const encodedEmoji = encodeURIComponent(link.emoji_code);

    // GET the redirect 3 times (follow redirects)
    for (let i = 0; i < 3; i++) {
      await fetch(`${BASE_URL}/${encodedEmoji}`);
    }

    // Check click count directly from DB (not exposed in API response)
    const count = dbQuery(`SELECT click_count FROM links WHERE id = '${link.id}'`);
    assert.ok(count, 'Should get click_count from DB');
    assert.ok(parseInt(count, 10) >= 3, `Expected click_count >= 3, got ${count}`);
  });
});

describe('Job-5: test_redis_cache_populated', () => {
  it('Redis cache is populated after redirect (cache-aside)', async () => {
    const token = await registerAndGetToken(uniqueEmail());
    const originalUrl = `https://example.com/redis-cache-${Date.now()}`;
    const link = await createLink(token, originalUrl);
    const encodedEmoji = encodeURIComponent(link.emoji_code);

    // Trigger cache-aside by hitting redirect
    await fetch(`${BASE_URL}/${encodedEmoji}`);

    // Small delay for async cache write
    await new Promise(r => setTimeout(r, 200));

    const cached = redisGet(`link:${link.emoji_code}`);
    assert.ok(cached, `Redis key link:${link.emoji_code} should exist after redirect`);
    assert.ok(cached.includes(originalUrl) || cached.includes('example.com'), `Cached value should contain original URL, got: ${cached}`);
  });
});

describe('Job-5: test_create_link_populates_cache', () => {
  it('POST /api/links immediately populates Redis cache', async () => {
    const token = await registerAndGetToken(uniqueEmail());
    const originalUrl = `https://example.com/create-cache-${Date.now()}`;
    const link = await createLink(token, originalUrl);

    // Small delay for async cache write
    await new Promise(r => setTimeout(r, 200));

    const cached = redisGet(`link:${link.emoji_code}`);
    assert.ok(cached, `Redis key link:${link.emoji_code} should exist after POST /api/links`);
  });
});

describe('Job-5: test_delete_link_clears_cache_and_404', () => {
  it('DELETE clears Redis cache and redirect returns 404', async () => {
    const token = await registerAndGetToken(uniqueEmail());
    const originalUrl = `https://example.com/delete-cache-${Date.now()}`;
    const link = await createLink(token, originalUrl);
    const encodedEmoji = encodeURIComponent(link.emoji_code);

    // Trigger cache population
    await fetch(`${BASE_URL}/${encodedEmoji}`);
    await new Promise(r => setTimeout(r, 200));

    // Verify cache exists
    const cachedBefore = redisGet(`link:${link.emoji_code}`);
    assert.ok(cachedBefore, 'Redis key should exist before DELETE');

    // Delete the link
    const { status: deleteStatus } = await api('DELETE', `/api/links/${link.id}`, { token });
    assert.equal(deleteStatus, 204, `Expected 204, got ${deleteStatus}`);

    // Small delay for cache invalidation
    await new Promise(r => setTimeout(r, 200));

    // Verify cache is cleared
    const cachedAfter = redisGet(`link:${link.emoji_code}`);
    assert.equal(cachedAfter, null, `Redis key should be cleared after DELETE, got: '${cachedAfter}'`);

    // Verify redirect returns 404
    const { status: redirectStatus } = await api('GET', `/${encodedEmoji}`, { redirect: 'manual' });
    assert.equal(redirectStatus, 404, `Expected 404 after DELETE, got ${redirectStatus}`);
  });
});

describe('Job-5: test_redirect_no_auth_required', () => {
  it('GET /{emoji_code} works without auth token (public redirect)', async () => {
    const token = await registerAndGetToken(uniqueEmail());
    const originalUrl = 'https://example.com/no-auth-redirect';
    const link = await createLink(token, originalUrl);
    const encodedEmoji = encodeURIComponent(link.emoji_code);

    // Request WITHOUT any auth token
    const res = await fetch(`${BASE_URL}/${encodedEmoji}`, { redirect: 'manual' });

    assert.equal(res.status, 302, `Expected 302 without auth, got ${res.status}`);
    const location = res.headers.get('location');
    assert.ok(location, 'Location header should be present');
    assert.ok(location.includes('example.com/no-auth-redirect'), `Location should contain original URL, got ${location}`);
  });
});

describe('Job-5: test_expired_link_returns_410', () => {
  it('GET /{emoji_code} returns 410 when link is expired', async () => {
    const token = await registerAndGetToken(uniqueEmail());
    const originalUrl = `https://example.com/expired-test-${Date.now()}`;
    const link = await createLink(token, originalUrl);
    const encodedEmoji = encodeURIComponent(link.emoji_code);

    // Set expires_at to 1 hour in the past via direct DB manipulation
    const sql = `UPDATE links SET expires_at = NOW() - INTERVAL '1 hour' WHERE emoji_code = '${link.emoji_code}'`;
    const updateResult = dbQuery(sql);
    assert.ok(updateResult !== null, 'DB update should succeed');

    // Also clear Redis cache so the server must check DB
    execSync(
      `docker compose exec -T redis redis-cli DEL "link:${link.emoji_code}"`,
      { encoding: 'utf-8', timeout: 5000 }
    );

    // GET the expired emoji URL
    const { status, body } = await api('GET', `/${encodedEmoji}`, { redirect: 'manual' });

    assert.equal(status, 410, `Expected 410 for expired link, got ${status}`);
    const bodyText = typeof body === 'string' ? body : JSON.stringify(body);
    assert.ok(
      bodyText.toLowerCase().includes('expired'),
      `Response body should contain 'expired', got: ${bodyText}`
    );
  });
});

describe('Job-5: test_expired_link_clears_redis_cache', () => {
  it('expired link clears Redis cache after 410 response', async () => {
    const token = await registerAndGetToken(uniqueEmail());
    const originalUrl = `https://example.com/expired-cache-${Date.now()}`;
    const link = await createLink(token, originalUrl);
    const encodedEmoji = encodeURIComponent(link.emoji_code);

    // Trigger cache population by hitting redirect
    await fetch(`${BASE_URL}/${encodedEmoji}`);
    await new Promise(r => setTimeout(r, 200));

    // Verify Redis key exists
    const cachedBefore = redisGet(`link:${link.emoji_code}`);
    assert.ok(cachedBefore, `Redis key link:${link.emoji_code} should exist before expiration`);

    // Set expires_at to 1 hour in the past via direct DB manipulation
    const sql = `UPDATE links SET expires_at = NOW() - INTERVAL '1 hour' WHERE emoji_code = '${link.emoji_code}'`;
    const updateResult = dbQuery(sql);
    assert.ok(updateResult !== null, 'DB update should succeed');

    // GET the expired emoji URL (expect 410)
    const { status } = await api('GET', `/${encodedEmoji}`, { redirect: 'manual' });
    assert.equal(status, 410, `Expected 410 for expired link, got ${status}`);

    // Small delay for cache invalidation
    await new Promise(r => setTimeout(r, 200));

    // Verify Redis key is deleted
    const cachedAfter = redisGet(`link:${link.emoji_code}`);
    assert.equal(cachedAfter, null, `Redis key should be cleared after expired redirect, got: '${cachedAfter}'`);
  });
});
