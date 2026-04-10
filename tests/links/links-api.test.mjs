import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';

const BASE_URL = 'http://localhost:8001';
const uniqueEmail = () => `test_${Date.now()}_${Math.random().toString(36).slice(2, 8)}@example.com`;

/**
 * Helper: make an HTTP request and return { status, body }.
 */
async function api(method, path, { body, token } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers['Authorization'] = `Bearer ${token}`;
  const res = await fetch(`${BASE_URL}${path}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json;
  try { json = JSON.parse(text); } catch { json = text; }
  return { status: res.status, body: json };
}

/** Register a new user and return the access_token. */
async function registerAndGetToken(email, password = 'securepass123') {
  const { body } = await api('POST', '/api/auth/register', {
    body: { email, password },
  });
  return body.access_token;
}

/** UUID v4 regex */
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Check if a character is an emoji (surrogate pair or common emoji ranges). */
function isEmoji(char) {
  const cp = char.codePointAt(0);
  // Common emoji ranges
  return (
    (cp >= 0x1F600 && cp <= 0x1F64F) || // Emoticons
    (cp >= 0x1F300 && cp <= 0x1F5FF) || // Misc Symbols and Pictographs
    (cp >= 0x1F680 && cp <= 0x1F6FF) || // Transport and Map
    (cp >= 0x1F900 && cp <= 0x1F9FF) || // Supplemental Symbols
    (cp >= 0x1FA00 && cp <= 0x1FA6F) || // Chess Symbols
    (cp >= 0x1FA70 && cp <= 0x1FAFF) || // Symbols Extended-A
    (cp >= 0x2600 && cp <= 0x26FF) ||   // Misc Symbols
    (cp >= 0x2700 && cp <= 0x27BF) ||   // Dingbats
    (cp >= 0xFE00 && cp <= 0xFE0F) ||   // Variation Selectors
    (cp >= 0x200D && cp <= 0x200D) ||   // Zero Width Joiner
    (cp >= 0x20E3 && cp <= 0x20E3) ||   // Combining Enclosing Keycap
    (cp >= 0xE0020 && cp <= 0xE007F) || // Tags
    (cp >= 0x1F1E0 && cp <= 0x1F1FF)    // Regional Indicators (flags)
  );
}

// ============================================================
// Link CRUD tests
// ============================================================
describe('Job-4: POST /api/links response shape', () => {
  let token;

  before(async () => {
    token = await registerAndGetToken(uniqueEmail());
  });

  it('test_create_link_response_shape: returns 201 with id, emoji_code, original_url, expires_at, created_at', async () => {
    const { status, body } = await api('POST', '/api/links', {
      token,
      body: { url: 'https://example.com/test' },
    });
    assert.equal(status, 201, `Expected 201, got ${status}`);
    assert.match(body.id, UUID_RE, 'id should be a UUID');
    assert.equal(typeof body.emoji_code, 'string', 'emoji_code should be a string');
    assert.ok(body.emoji_code.length > 0, 'emoji_code should not be empty');
    assert.equal(body.original_url, 'https://example.com/test', 'original_url should match');
    assert.ok('expires_at' in body, 'Response should contain expires_at');
    assert.ok(body.created_at, 'Response should contain created_at');
  });
});

describe('Job-4: POST /api/links with expiration', () => {
  let token;

  before(async () => {
    token = await registerAndGetToken(uniqueEmail());
  });

  it('test_create_link_with_24h_expiration: expires_at is ~24h in the future', async () => {
    const beforeCreate = Date.now();
    const { status, body } = await api('POST', '/api/links', {
      token,
      body: { url: 'https://example.com/expire-test', expiration: '24h' },
    });
    assert.equal(status, 201, `Expected 201, got ${status}`);
    assert.ok(body.expires_at, 'expires_at should be set');

    // Backend may return naive UTC datetime without Z suffix; append Z if missing
    const raw = body.expires_at.endsWith('Z') ? body.expires_at : body.expires_at + 'Z';
    const expiresAt = new Date(raw).getTime();
    const expectedMin = beforeCreate + 23 * 60 * 60 * 1000; // 23h
    const expectedMax = beforeCreate + 25 * 60 * 60 * 1000; // 25h
    assert.ok(
      expiresAt >= expectedMin && expiresAt <= expectedMax,
      `expires_at should be ~24h from now, got ${body.expires_at}`,
    );
  });
});

describe('Job-4: GET /api/links returns user links', () => {
  let token;

  before(async () => {
    token = await registerAndGetToken(uniqueEmail());
    // Create 2 links
    await api('POST', '/api/links', { token, body: { url: 'https://example.com/first' } });
    // Small delay to ensure distinct created_at
    await new Promise(r => setTimeout(r, 50));
    await api('POST', '/api/links', { token, body: { url: 'https://example.com/second' } });
  });

  it('test_list_links: returns links in created_at DESC order with correct fields', async () => {
    const { status, body } = await api('GET', '/api/links', { token });
    assert.equal(status, 200, `Expected 200, got ${status}`);
    assert.ok(Array.isArray(body.links), 'body.links should be an array');
    assert.ok(body.links.length >= 2, `Expected at least 2 links, got ${body.links.length}`);

    // Verify DESC order
    const dates = body.links.map(l => new Date(l.created_at).getTime());
    for (let i = 1; i < dates.length; i++) {
      assert.ok(dates[i - 1] >= dates[i], 'Links should be in created_at DESC order');
    }

    // Verify fields on first link
    const link = body.links[0];
    assert.match(link.id, UUID_RE);
    assert.ok(link.emoji_code);
    assert.ok(link.original_url);
    assert.ok(link.created_at);
  });
});

describe('Job-4: DELETE /api/links/{id} owner', () => {
  let token;
  let linkId;

  before(async () => {
    token = await registerAndGetToken(uniqueEmail());
    const { body } = await api('POST', '/api/links', {
      token,
      body: { url: 'https://example.com/to-delete' },
    });
    linkId = body.id;
  });

  it('test_delete_own_link: returns 204 and link is removed from list', async () => {
    const { status } = await api('DELETE', `/api/links/${linkId}`, { token });
    assert.equal(status, 204, `Expected 204, got ${status}`);

    // Verify link is gone
    const { body: listBody } = await api('GET', '/api/links', { token });
    const ids = (listBody.links || []).map(l => l.id);
    assert.ok(!ids.includes(linkId), 'Deleted link should not appear in list');
  });
});

describe('Job-4: DELETE /api/links/{id} non-owner', () => {
  it('test_delete_other_users_link: returns 403', async () => {
    // User A creates a link
    const tokenA = await registerAndGetToken(uniqueEmail());
    const { body } = await api('POST', '/api/links', {
      token: tokenA,
      body: { url: 'https://example.com/user-a-link' },
    });
    const linkId = body.id;

    // User B tries to delete it
    const tokenB = await registerAndGetToken(uniqueEmail());
    const { status } = await api('DELETE', `/api/links/${linkId}`, { token: tokenB });
    assert.equal(status, 403, `Expected 403, got ${status}`);
  });
});

describe('Job-4: DELETE /api/links/{id} non-existent', () => {
  let token;

  before(async () => {
    token = await registerAndGetToken(uniqueEmail());
  });

  it('test_delete_nonexistent_link: returns 404', async () => {
    const fakeId = '00000000-0000-4000-8000-000000000000';
    const { status } = await api('DELETE', `/api/links/${fakeId}`, { token });
    assert.equal(status, 404, `Expected 404, got ${status}`);
  });
});

describe('Job-4: Auth required for link endpoints', () => {
  it('test_create_link_no_auth: returns 401 or 403', async () => {
    const { status } = await api('POST', '/api/links', {
      body: { url: 'https://example.com/no-auth' },
    });
    assert.ok(status === 401 || status === 403, `Expected 401 or 403, got ${status}`);
  });

  it('test_list_links_no_auth: returns 401 or 403', async () => {
    const { status } = await api('GET', '/api/links');
    assert.ok(status === 401 || status === 403, `Expected 401 or 403, got ${status}`);
  });

  it('test_delete_link_no_auth: returns 401 or 403', async () => {
    const fakeId = '00000000-0000-4000-8000-000000000000';
    const { status } = await api('DELETE', `/api/links/${fakeId}`);
    assert.ok(status === 401 || status === 403, `Expected 401 or 403, got ${status}`);
  });
});

describe('Job-4: Emoji codes use valid emoji characters', () => {
  let token;

  before(async () => {
    token = await registerAndGetToken(uniqueEmail());
  });

  it('test_emoji_code_valid_characters: each character in emoji_code is an emoji', async () => {
    const { body } = await api('POST', '/api/links', {
      token,
      body: { url: 'https://example.com/emoji-check' },
    });
    const emojiCode = body.emoji_code;
    assert.ok(emojiCode, 'emoji_code should exist');

    // Iterate over code points (handles surrogate pairs)
    const chars = [...emojiCode];
    assert.ok(chars.length >= 2, 'emoji_code should have at least 2 characters');
    for (const char of chars) {
      assert.ok(isEmoji(char), `Character "${char}" (U+${char.codePointAt(0).toString(16).toUpperCase()}) should be an emoji`);
    }
  });
});

// ============================================================
// Additional coverage tests
// ============================================================

describe('Job-4: Emoji code uniqueness smoke test', () => {
  let token;

  before(async () => {
    token = await registerAndGetToken(uniqueEmail());
  });

  it('test_emoji_codes_unique: 12 created links all have distinct emoji_codes', async () => {
    const codes = [];
    for (let i = 0; i < 12; i++) {
      const { status, body } = await api('POST', '/api/links', {
        token,
        body: { url: `https://example.com/unique-test-${i}` },
      });
      assert.equal(status, 201, `Expected 201 for link ${i}, got ${status}`);
      codes.push(body.emoji_code);
    }
    const unique = new Set(codes);
    assert.equal(unique.size, codes.length, `Expected all ${codes.length} emoji_codes to be distinct, but got ${unique.size} unique out of: ${codes.join(', ')}`);
  });
});

describe('Job-4: Link without expiration has null expires_at', () => {
  let token;

  before(async () => {
    token = await registerAndGetToken(uniqueEmail());
  });

  it('test_no_expiration_param: expires_at is null when no expiration is provided', async () => {
    const { status, body } = await api('POST', '/api/links', {
      token,
      body: { url: 'https://example.com/no-expire' },
    });
    assert.equal(status, 201, `Expected 201, got ${status}`);
    assert.equal(body.expires_at, null, `expires_at should be null, got ${body.expires_at}`);
  });
});

describe('Job-4: Link with 1h expiration', () => {
  let token;

  before(async () => {
    token = await registerAndGetToken(uniqueEmail());
  });

  it('test_1h_expiration: expires_at is approximately 1 hour in the future', async () => {
    const beforeCreate = Date.now();
    const { status, body } = await api('POST', '/api/links', {
      token,
      body: { url: 'https://example.com/1h-expire', expiration: '1h' },
    });
    assert.equal(status, 201, `Expected 201, got ${status}`);
    assert.ok(body.expires_at, 'expires_at should be set for 1h expiration');

    const raw = body.expires_at.endsWith('Z') ? body.expires_at : body.expires_at + 'Z';
    const expiresAt = new Date(raw).getTime();
    const expectedMin = beforeCreate + 50 * 60 * 1000; // 50 minutes (tolerance)
    const expectedMax = beforeCreate + 70 * 60 * 1000; // 70 minutes (tolerance)
    assert.ok(
      expiresAt >= expectedMin && expiresAt <= expectedMax,
      `expires_at should be ~1h from now, got ${body.expires_at}`,
    );
  });
});

describe('Job-4: Non-owner DELETE does not remove link', () => {
  it('test_non_owner_delete_preserves_link: link still exists after 403 from non-owner', async () => {
    // User A creates a link
    const tokenA = await registerAndGetToken(uniqueEmail());
    const { body: created } = await api('POST', '/api/links', {
      token: tokenA,
      body: { url: 'https://example.com/preserve-test' },
    });
    const linkId = created.id;

    // User B tries to delete it — should get 403
    const tokenB = await registerAndGetToken(uniqueEmail());
    const { status: deleteStatus } = await api('DELETE', `/api/links/${linkId}`, { token: tokenB });
    assert.equal(deleteStatus, 403, `Expected 403, got ${deleteStatus}`);

    // Verify link STILL exists in User A's list
    const { status: listStatus, body: listBody } = await api('GET', '/api/links', { token: tokenA });
    assert.equal(listStatus, 200, `Expected 200, got ${listStatus}`);
    const ids = (listBody.links || []).map(l => l.id);
    assert.ok(ids.includes(linkId), 'Link should still exist after non-owner DELETE attempt');
  });
});

describe('Job-4: 7-day expiration', () => {
  let token;

  before(async () => {
    token = await registerAndGetToken(uniqueEmail());
  });

  it('test_7d_expiration: expires_at is ~7 days in the future', async () => {
    const beforeCreate = Date.now();
    const { status, body } = await api('POST', '/api/links', {
      token,
      body: { url: 'https://example.com/7d-expire', expiration: '7d' },
    });
    assert.equal(status, 201, `Expected 201, got ${status}`);
    assert.ok(body.expires_at, 'expires_at should be set for 7d expiration');

    const raw = body.expires_at.endsWith('Z') ? body.expires_at : body.expires_at + 'Z';
    const expiresAt = new Date(raw).getTime();
    const expectedMin = beforeCreate + 6.5 * 24 * 60 * 60 * 1000; // 6.5 days
    const expectedMax = beforeCreate + 7.5 * 24 * 60 * 60 * 1000; // 7.5 days
    assert.ok(
      expiresAt >= expectedMin && expiresAt <= expectedMax,
      `expires_at should be ~7d from now, got ${body.expires_at}`,
    );
  });
});

describe('Job-4: 30-day expiration', () => {
  let token;

  before(async () => {
    token = await registerAndGetToken(uniqueEmail());
  });

  it('test_30d_expiration: expires_at is ~30 days in the future', async () => {
    const beforeCreate = Date.now();
    const { status, body } = await api('POST', '/api/links', {
      token,
      body: { url: 'https://example.com/30d-expire', expiration: '30d' },
    });
    assert.equal(status, 201, `Expected 201, got ${status}`);
    assert.ok(body.expires_at, 'expires_at should be set for 30d expiration');

    const raw = body.expires_at.endsWith('Z') ? body.expires_at : body.expires_at + 'Z';
    const expiresAt = new Date(raw).getTime();
    const expectedMin = beforeCreate + 29 * 24 * 60 * 60 * 1000; // 29 days
    const expectedMax = beforeCreate + 31 * 24 * 60 * 60 * 1000; // 31 days
    assert.ok(
      expiresAt >= expectedMin && expiresAt <= expectedMax,
      `expires_at should be ~30d from now, got ${body.expires_at}`,
    );
  });
});

describe('Job-4: Created link appears in list', () => {
  let token;

  before(async () => {
    token = await registerAndGetToken(uniqueEmail());
  });

  it('test_created_link_in_list: POST a link then GET /api/links contains it', async () => {
    const testUrl = `https://example.com/list-check-${Date.now()}`;
    const { status: createStatus, body: created } = await api('POST', '/api/links', {
      token,
      body: { url: testUrl },
    });
    assert.equal(createStatus, 201, `Expected 201, got ${createStatus}`);

    const { status: listStatus, body: listBody } = await api('GET', '/api/links', { token });
    assert.equal(listStatus, 200, `Expected 200, got ${listStatus}`);

    const found = (listBody.links || []).find(
      l => l.emoji_code === created.emoji_code && l.original_url === testUrl,
    );
    assert.ok(found, `Expected to find link with emoji_code="${created.emoji_code}" and original_url="${testUrl}" in list`);
  });
});
