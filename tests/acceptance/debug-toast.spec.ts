import { test, expect } from '@playwright/test';

const BASE_URL = process.env.BASE_URL ?? 'http://localhost:8080';

test('debug: trace toast flow', async ({ page }) => {
  const logs: string[] = [];
  page.on('console', (msg) => logs.push(`[${msg.type()}] ${msg.text()}`));
  page.on('request', (r) => { if (r.url().includes('/api/profiles/me') || r.url().includes('/badges')) logs.push(`>REQ ${r.method()} ${r.url()}`); });
  page.on('response', (r) => { if (r.url().includes('/api/profiles/me') || r.url().includes('/badges')) logs.push(`<RES ${r.status()} ${r.url()}`); });

  const email = `dbg-${Date.now()}@test.com`;
  const reg = await page.context().request.post(`${BASE_URL}/api/auth/register`, { data: { email, password: 'testpass123' } });
  const regBody = await reg.json();
  const token = regBody.access_token;
  const user = regBody.user;

  await page.goto(`${BASE_URL}/`);
  await page.evaluate(({ t, u }) => {
    localStorage.setItem('emojink_token', t);
    localStorage.setItem('emojink_user', JSON.stringify(u));
    sessionStorage.setItem('emojink_username_claim_skip', '1');
  }, { t: token, u: user });

  let meHits = 0;
  await page.route('**/api/profiles/me', async (route, req) => {
    meHits++;
    logs.push(`ROUTE intercepted ${req.method()} ${req.url()}`);
    if (req.method() !== 'GET') { await route.continue(); return; }
    const res = await route.fetch();
    const original = await res.json().catch(() => ({}));
    logs.push(`ROUTE original: ${JSON.stringify(original).slice(0, 200)}`);
    const inner = original?.data ?? {};
    const mutated = { ...original, data: { ...inner, user_id: inner?.user_id ?? user.id, newly_earned: ['first_link'], badges: [] } };
    logs.push(`ROUTE mutated: ${JSON.stringify(mutated).slice(0, 200)}`);
    await route.fulfill({ status: res.status(), headers: { 'content-type': 'application/json' }, body: JSON.stringify(mutated) });
  });

  await page.route('**/api/users/**/badges', async (route) => {
    logs.push(`ROUTE badges stub: ${route.request().url()}`);
    await route.fulfill({
      status: 200,
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ data: { earned: [{ slug: 'first_link', name: 'First Link', icon_emoji: '🎉', description: 'nice' }], locked: [] }, error: null }),
    });
  });

  await page.goto(`${BASE_URL}/profile/settings`);
  await page.waitForTimeout(4000);

  const stackCount = await page.getByTestId('badge-toast-stack').count();
  const toastCount = await page.locator('[data-testid^="badge-unlock-toast-"]').count();
  logs.push(`meHits=${meHits} stackCount=${stackCount} toastCount=${toastCount}`);
  console.log('=== LOGS ===');
  for (const l of logs) console.log(l);
  console.log('=== END ===');
});
