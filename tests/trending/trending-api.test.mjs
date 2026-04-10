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
  const text = await res.text();
  let json;
  try { json = JSON.parse(text); } catch { json = text; }
  return { status: res.status, body: json, headers: res.headers };
}

async function registerAndGetToken(email, password = 'securepass123') {
  const { body } = await api('POST', '/api/auth/register', {
    body: { email, password },
  });
  return body.access_token;
}

async function createLink(token, url = 'https://example.com/test', opts = {}) {
  const payload = { url, ...opts };
  const { body } = await api('POST', '/api/links', { token, body: payload });
  return body;
}

function clearTrendingCache() {
  try {
    execSync(
      `docker compose exec -T redis redis-cli -p 6379 KEYS "*trending*"`,
      { encoding: 'utf-8', timeout: 5000 }
    );
    // Delete all trending-related keys
    execSync(
      `docker compose exec -T redis redis-cli -p 6379 --scan --pattern "*trending*" | xargs -r docker compose exec -T redis redis-cli -p 6379 DEL`,
      { encoding: 'utf-8', timeout: 5000 }
    );
  } catch {
    // If no keys found or command fails, that's fine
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

// Shared state
let token;
let linkA, linkB, linkC;
let trendingData;

describe('Job-8: Trending + Public API', () => {
  before(async () => {
    // Clear trending cache before tests
    clearTrendingCache();

    // Register user and create 3 links
    token = await registerAndGetToken(uniqueEmail());
    linkA = await createLink(token, `https://example.com/trending-a-${Date.now()}`);
    linkB = await createLink(token, `https://example.com/trending-b-${Date.now()}`);
    linkC = await createLink(token, `https://example.com/trending-c-${Date.now()}`);

    // Generate clicks: A=5, B=3, C=1
    const clickLink = async (link, times) => {
      const encodedEmoji = encodeURIComponent(link.emoji_code);
      for (let i = 0; i < times; i++) {
        await fetch(`${BASE_URL}/${encodedEmoji}`, { redirect: 'manual' });
      }
    };

    await clickLink(linkA, 5);
    await clickLink(linkB, 3);
    await clickLink(linkC, 1);

    // Wait for BackgroundTasks to process
    await new Promise(r => setTimeout(r, 2000));

    // Clear trending cache so it's rebuilt with fresh data
    clearTrendingCache();
  });

  it('test_trending_no_auth_required', async () => {
    const res = await fetch(`${BASE_URL}/api/trending`);
    assert.equal(res.status, 200, `GET /api/trending without auth should return 200, got ${res.status}`);
  });

  it('test_trending_sorted_by_click_count_desc', async () => {
    const { status, body } = await api('GET', '/api/trending');
    assert.equal(status, 200, `Expected 200, got ${status}`);

    const items = Array.isArray(body) ? body : body.items || body.data || body.trending || [];
    assert.ok(items.length >= 3, `Should have at least 3 items, got ${items.length}`);

    for (let i = 0; i < items.length - 1; i++) {
      assert.ok(
        items[i].click_count >= items[i + 1].click_count,
        `Items not sorted desc: index ${i} has ${items[i].click_count}, index ${i + 1} has ${items[i + 1].click_count}`
      );
    }

    // Store for other tests
    trendingData = items;
  });

  it('test_trending_response_shape', async () => {
    const { status, body } = await api('GET', '/api/trending');
    assert.equal(status, 200);

    const items = Array.isArray(body) ? body : body.items || body.data || body.trending || [];
    assert.ok(items.length > 0, 'Should have at least one trending item');

    for (const item of items) {
      // Required fields
      assert.equal(typeof item.emoji_code, 'string', `emoji_code should be string, got ${typeof item.emoji_code}`);
      assert.equal(typeof item.click_count, 'number', `click_count should be number, got ${typeof item.click_count}`);
      assert.equal(typeof item.created_at, 'string', `created_at should be string, got ${typeof item.created_at}`);

      // Forbidden fields (privacy)
      assert.equal(item.original_url, undefined, 'original_url should NOT be exposed in trending');
      assert.equal(item.user_id, undefined, 'user_id should NOT be exposed in trending');
    }
  });

  it('test_trending_excludes_expired_links', async () => {
    // Create a link with expiration
    const expLink = await createLink(token, `https://example.com/expire-trending-${Date.now()}`, { expiration: '1h' });
    const encodedEmoji = encodeURIComponent(expLink.emoji_code);

    // Generate some clicks so it would appear in trending
    for (let i = 0; i < 3; i++) {
      await fetch(`${BASE_URL}/${encodedEmoji}`, { redirect: 'manual' });
    }
    await new Promise(r => setTimeout(r, 2000));

    // Set expires_at to the past
    const sql = `UPDATE links SET expires_at = NOW() - INTERVAL '1 hour' WHERE emoji_code = '${expLink.emoji_code}'`;
    const updateResult = dbQuery(sql);
    assert.ok(updateResult !== null, 'DB update should succeed');

    // Clear trending cache so it rebuilds
    clearTrendingCache();

    const { status, body } = await api('GET', '/api/trending');
    assert.equal(status, 200);

    const items = Array.isArray(body) ? body : body.items || body.data || body.trending || [];
    const found = items.find(item => item.emoji_code === expLink.emoji_code);
    assert.equal(found, undefined, `Expired link ${expLink.emoji_code} should NOT appear in trending results`);
  });

  it('test_trending_max_20', async () => {
    const { status, body } = await api('GET', '/api/trending');
    assert.equal(status, 200);

    const items = Array.isArray(body) ? body : body.items || body.data || body.trending || [];
    assert.ok(items.length <= 20, `Trending should return at most 20 items, got ${items.length}`);
  });
});
