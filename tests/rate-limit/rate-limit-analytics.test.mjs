import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';

const BASE_URL = 'http://localhost:8001';
const uniqueEmail = () => `test_${Date.now()}_${Math.random().toString(36).slice(2, 8)}@example.com`;

async function api(method, path, { body, token, redirect, headers: extraHeaders } = {}) {
  const headers = { 'Content-Type': 'application/json', ...extraHeaders };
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

function redisCmd(cmd) {
  try {
    return execSync(
      `docker compose exec -T redis redis-cli ${cmd}`,
      { encoding: 'utf-8', timeout: 10000 }
    ).trim();
  } catch {
    return null;
  }
}

function dbQuery(sql) {
  try {
    return execSync(
      `docker compose exec -T postgres psql -U emojink -d emojink -t -A -c "${sql}"`,
      { encoding: 'utf-8', timeout: 5000 }
    ).trim();
  } catch {
    return null;
  }
}

// ============================================================
// Job-6: Rate Limiting + Analytics Logging
// ============================================================

describe('Job-6: test_redirect_rate_limit_429_body', () => {
  it('returns 429 with "Rate limit exceeded" when redirect rate limit is hit', async () => {
    const token = await registerAndGetToken(uniqueEmail());
    const link = await createLink(token, 'https://example.com/rate-limit-redirect');
    const encodedEmoji = encodeURIComponent(link.emoji_code);

    // First, make a request to discover what IP the backend sees for us
    await api('GET', `/${encodedEmoji}`, { redirect: 'manual' });
    await new Promise(r => setTimeout(r, 200));

    // Find the ratelimit:redirect:* key that was just created
    const keys = redisCmd('KEYS "ratelimit:redirect:*"');
    assert.ok(keys, 'Should find at least one ratelimit:redirect:* key');
    const rlKey = keys.split('\n')[0].trim();

    // Clear and re-populate with 300 entries to hit the limit
    redisCmd(`DEL "${rlKey}"`);
    const now = Date.now() / 1000;
    const args = Array.from({ length: 300 }, (_, i) => {
      const score = now - (i * 0.01);
      return `${score} prefill-${i}`;
    }).join(' ');
    redisCmd(`ZADD "${rlKey}" ${args}`);

    // One more request should trigger 429
    const { status, body } = await api('GET', `/${encodedEmoji}`, { redirect: 'manual' });

    // Clean up
    redisCmd(`DEL "${rlKey}"`);

    assert.equal(status, 429, `Expected 429, got ${status}`);
    const bodyText = typeof body === 'string' ? body : JSON.stringify(body);
    assert.ok(
      bodyText.includes('Rate limit exceeded'),
      `Body should contain 'Rate limit exceeded', got: ${bodyText}`
    );
  });
});

describe('Job-6: test_creation_rate_limit_429', () => {
  it('returns 429 with "Rate limit exceeded" when creation rate limit is hit', async () => {
    const email = uniqueEmail();
    const token = await registerAndGetToken(email);

    // Get user ID from DB to construct the rate limit key
    const userId = dbQuery(`SELECT id FROM users WHERE email = '${email}'`);
    assert.ok(userId, 'Should find user in DB');

    const rlKey = `ratelimit:create:${userId}`;

    // Clear any existing rate limit key
    redisCmd(`DEL "${rlKey}"`);

    // Pre-populate 50 entries in a single ZADD call
    const now = Date.now() / 1000;
    const args = Array.from({ length: 50 }, (_, i) => {
      const score = now - (i * 0.1);
      return `${score} prefill-${i}`;
    }).join(' ');
    redisCmd(`ZADD "${rlKey}" ${args}`);

    // One more creation should trigger 429
    const { status, body } = await api('POST', '/api/links', {
      token,
      body: { url: 'https://example.com/rate-limit-create' },
    });

    // Clean up
    redisCmd(`DEL "${rlKey}"`);

    assert.equal(status, 429, `Expected 429, got ${status}`);
    const bodyText = typeof body === 'string' ? body : JSON.stringify(body);
    assert.ok(
      bodyText.includes('Rate limit exceeded'),
      `Body should contain 'Rate limit exceeded', got: ${bodyText}`
    );
  });
});

describe('Job-6: test_click_event_recorded_after_redirect', () => {
  it('records a click_event with correct fields after redirect', async () => {
    const token = await registerAndGetToken(uniqueEmail());
    const originalUrl = `https://example.com/analytics-click-${Date.now()}`;
    const link = await createLink(token, originalUrl);
    const encodedEmoji = encodeURIComponent(link.emoji_code);

    // GET the redirect URL with a user-agent
    await fetch(`${BASE_URL}/${encodedEmoji}`, {
      redirect: 'manual',
      headers: { 'User-Agent': 'TestAgent/1.0' },
    });

    // Wait for BackgroundTask to complete
    await new Promise(r => setTimeout(r, 1500));

    // Query click_events for this link
    const row = dbQuery(
      `SELECT link_id, ip_address, user_agent, clicked_at FROM click_events WHERE link_id = '${link.id}' LIMIT 1`
    );
    assert.ok(row, `Should find a click_event for link_id ${link.id}`);

    const [linkId, ipAddress, userAgent, clickedAt] = row.split('|');
    assert.equal(linkId, link.id, `link_id should match, got ${linkId}`);
    assert.ok(ipAddress && ipAddress.length > 0, `ip_address should be non-null, got: '${ipAddress}'`);
    assert.ok(userAgent && userAgent.length > 0, `user_agent should be non-null, got: '${userAgent}'`);
    assert.ok(clickedAt && clickedAt.length > 0, `clicked_at should be non-null, got: '${clickedAt}'`);
  });
});

describe('Job-6: test_click_event_captures_referrer', () => {
  it('records the Referer header in click_events', async () => {
    const token = await registerAndGetToken(uniqueEmail());
    const originalUrl = `https://example.com/analytics-referrer-${Date.now()}`;
    const link = await createLink(token, originalUrl);
    const encodedEmoji = encodeURIComponent(link.emoji_code);

    // GET the redirect with a Referer header
    await fetch(`${BASE_URL}/${encodedEmoji}`, {
      redirect: 'manual',
      headers: {
        'User-Agent': 'TestAgent/1.0',
        'Referer': 'https://twitter.com',
      },
    });

    // Wait for BackgroundTask to complete
    await new Promise(r => setTimeout(r, 1500));

    // Query click_events for this link's referrer
    const referrer = dbQuery(
      `SELECT referrer FROM click_events WHERE link_id = '${link.id}' ORDER BY clicked_at DESC LIMIT 1`
    );
    assert.ok(referrer, `Should find a click_event for link_id ${link.id}`);
    assert.ok(
      referrer.includes('twitter.com'),
      `referrer should contain 'twitter.com', got: '${referrer}'`
    );
  });
});
