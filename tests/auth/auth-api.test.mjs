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

// ============================================================
// Registration tests
// ============================================================
describe('Job-3: Auth Registration', () => {
  it('test_register_success: returns 201 with access_token and token_type bearer', async () => {
    const email = uniqueEmail();
    const { status, body } = await api('POST', '/api/auth/register', {
      body: { email, password: 'securepass123' },
    });
    assert.equal(status, 201, `Expected 201, got ${status}`);
    assert.ok(body.access_token, 'Response should contain access_token');
    assert.equal(body.token_type, 'bearer', 'token_type should be bearer');
  });

  it('test_register_duplicate_email: returns 409 for existing email', async () => {
    const email = uniqueEmail();
    // First registration
    await api('POST', '/api/auth/register', {
      body: { email, password: 'securepass123' },
    });
    // Duplicate
    const { status } = await api('POST', '/api/auth/register', {
      body: { email, password: 'anotherpass123' },
    });
    assert.equal(status, 409, `Expected 409, got ${status}`);
  });

  it('test_register_invalid_email: returns 422 for bad email format', async () => {
    const { status } = await api('POST', '/api/auth/register', {
      body: { email: 'not-an-email', password: 'securepass123' },
    });
    assert.equal(status, 422, `Expected 422, got ${status}`);
  });

  it('test_register_short_password: returns 422 for password < 8 chars', async () => {
    const email = uniqueEmail();
    const { status } = await api('POST', '/api/auth/register', {
      body: { email, password: 'short' },
    });
    assert.equal(status, 422, `Expected 422, got ${status}`);
  });
});

// ============================================================
// Login tests
// ============================================================
describe('Job-3: Auth Login', () => {
  const loginEmail = uniqueEmail();
  const loginPassword = 'loginpass1234';

  before(async () => {
    await api('POST', '/api/auth/register', {
      body: { email: loginEmail, password: loginPassword },
    });
  });

  it('test_login_success: returns 200 with access_token and token_type bearer', async () => {
    const { status, body } = await api('POST', '/api/auth/login', {
      body: { email: loginEmail, password: loginPassword },
    });
    assert.equal(status, 200, `Expected 200, got ${status}`);
    assert.ok(body.access_token, 'Response should contain access_token');
    assert.equal(body.token_type, 'bearer', 'token_type should be bearer');
  });

  it('test_login_wrong_password: returns 401 for wrong password', async () => {
    const { status } = await api('POST', '/api/auth/login', {
      body: { email: loginEmail, password: 'wrongpassword' },
    });
    assert.equal(status, 401, `Expected 401, got ${status}`);
  });

  it('test_login_nonexistent_user: returns 401 for unknown email', async () => {
    const { status } = await api('POST', '/api/auth/login', {
      body: { email: 'nonexistent_user@example.com', password: 'somepass123' },
    });
    assert.equal(status, 401, `Expected 401, got ${status}`);
  });
});

// ============================================================
// /me endpoint tests
// ============================================================
describe('Job-3: Auth /me', () => {
  let validToken;
  const meEmail = uniqueEmail();

  before(async () => {
    const { body } = await api('POST', '/api/auth/register', {
      body: { email: meEmail, password: 'mepassword123' },
    });
    validToken = body.access_token;
  });

  it('test_me_authenticated: returns user info with valid JWT', async () => {
    const { status, body } = await api('GET', '/api/auth/me', { token: validToken });
    assert.equal(status, 200, `Expected 200, got ${status}`);
    assert.ok(body.id, 'Response should contain id');
    assert.equal(body.email, meEmail, 'Response email should match registered email');
    assert.ok(body.created_at, 'Response should contain created_at');
  });

  it('test_me_no_token: returns 401/403 without Authorization header', async () => {
    const { status } = await api('GET', '/api/auth/me');
    assert.ok(status === 401 || status === 403, `Expected 401 or 403, got ${status}`);
  });

  it('test_me_invalid_token: returns 401/403 with garbage JWT', async () => {
    const { status } = await api('GET', '/api/auth/me', { token: 'garbage.invalid.token' });
    assert.ok(status === 401 || status === 403, `Expected 401 or 403, got ${status}`);
  });
});
