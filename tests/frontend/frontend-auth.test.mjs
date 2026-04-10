import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

const FRONTEND_URL = 'http://localhost:3000';
const API_URL = 'http://localhost:8001';
const uniqueEmail = () => `test_${Date.now()}_${Math.random().toString(36).slice(2, 8)}@example.com`;

async function fetchPage(path) {
  const res = await fetch(`${FRONTEND_URL}${path}`);
  const html = await res.text();
  return { status: res.status, html };
}

async function api(method, path, { body } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  const opts = { method, headers };
  if (body) opts.body = JSON.stringify(body);
  const res = await fetch(`${API_URL}${path}`, opts);
  const text = await res.text();
  let json;
  try { json = JSON.parse(text); } catch { json = text; }
  return { status: res.status, body: json };
}

// Helper: fetch the JS bundle and return its contents
async function getJsBundle() {
  const { html } = await fetchPage('/');
  const jsMatch = html.match(/src="([^"]*\.js[^"]*)"/);
  assert.ok(jsMatch, 'Should find JS bundle in HTML');
  const jsUrl = `${FRONTEND_URL}${jsMatch[1]}`;
  const res = await fetch(jsUrl);
  return await res.text();
}

let jsBundleCache = null;
async function getCachedJsBundle() {
  if (!jsBundleCache) jsBundleCache = await getJsBundle();
  return jsBundleCache;
}

describe('Job-9: Frontend Scaffold + Auth Pages', () => {
  it('test_signup_page_renders', async () => {
    // SPA: all routes serve index.html with 200; verify the JS bundle contains signup page text
    const { status } = await fetchPage('/signup');
    assert.equal(status, 200, `GET /signup should return 200, got ${status}`);
    const js = await getCachedJsBundle();
    assert.ok(
      js.includes('Join the party'),
      'JS bundle should contain "Join the party" heading text for signup page'
    );
  });

  it('test_login_page_renders', async () => {
    const { status } = await fetchPage('/login');
    assert.equal(status, 200, `GET /login should return 200, got ${status}`);
    const js = await getCachedJsBundle();
    assert.ok(
      js.includes('Welcome back'),
      'JS bundle should contain "Welcome back" heading text for login page'
    );
  });

  it('test_trending_page_renders', async () => {
    const { status, html } = await fetchPage('/trending');
    assert.equal(status, 200, `GET /trending should return 200, got ${status}`);
    assert.ok(
      html.includes('<div id="root"'),
      'Trending page should contain SPA root element'
    );
  });

  it('test_homepage_renders', async () => {
    const { status } = await fetchPage('/');
    assert.equal(status, 200, `GET / should return 200, got ${status}`);
  });

  it('test_signup_api_integration', async () => {
    const email = uniqueEmail();
    const { status, body } = await api('POST', '/api/auth/register', {
      body: { email, password: 'securepass123' },
    });
    assert.equal(status, 201, `POST /api/auth/register should return 201, got ${status}`);
    assert.ok(
      body.access_token || body.token,
      `Response should contain JWT token, got keys: ${Object.keys(body).join(', ')}`
    );
  });

  it('test_login_api_integration', async () => {
    const email = uniqueEmail();
    // Register first
    await api('POST', '/api/auth/register', {
      body: { email, password: 'securepass123' },
    });
    // Then login
    const { status, body } = await api('POST', '/api/auth/login', {
      body: { email, password: 'securepass123' },
    });
    assert.equal(status, 200, `POST /api/auth/login should return 200, got ${status}`);
    assert.ok(
      body.access_token || body.token,
      `Response should contain JWT token, got keys: ${Object.keys(body).join(', ')}`
    );
  });

  it('test_protected_routes_exist', async () => {
    // SPA serves index.html for all routes; auth check is client-side
    const routes = ['/dashboard', '/my-links'];
    for (const route of routes) {
      const { status } = await fetchPage(route);
      assert.equal(status, 200, `GET ${route} should return 200 (SPA route), got ${status}`);
    }
  });

  it('test_navbar_html_present', async () => {
    // In an SPA the navbar text is in the JS bundle, not the raw HTML
    const js = await getCachedJsBundle();
    assert.ok(
      js.includes('emojink'),
      'JS bundle should contain "emojink" logo text from Navbar component'
    );
  });

  it('test_design_colors_in_css', async () => {
    const { html } = await fetchPage('/');
    const cssMatches = html.match(/href="([^"]*\.css[^"]*)"/g) || [];
    assert.ok(cssMatches.length > 0, 'Should find at least one CSS bundle link in HTML');

    let allCss = '';
    for (const match of cssMatches) {
      const href = match.match(/href="([^"]*)"/)[1];
      const cssUrl = href.startsWith('http') ? href : `${FRONTEND_URL}${href}`;
      const res = await fetch(cssUrl);
      assert.equal(res.status, 200, `CSS bundle ${href} should return 200`);
      allCss += await res.text();
    }

    assert.ok(
      allCss.includes('#fef7f0') || allCss.includes('fef7f0'),
      'CSS should contain background color #fef7f0'
    );
    assert.ok(
      allCss.includes('#e85d75') || allCss.includes('e85d75'),
      'CSS should contain primary color #e85d75'
    );
  });
});
