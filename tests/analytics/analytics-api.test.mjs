import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

const BASE_URL = 'http://localhost:8001';
const uniqueEmail = () => `test_${Date.now()}_${Math.random().toString(36).slice(2, 8)}@example.com`;

async function api(method, path, { body, token, redirect, headers: extraHeaders } = {}) {
  const headers = { 'Content-Type': 'application/json', ...extraHeaders };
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

async function createLink(token, url = 'https://example.com/test') {
  const { body } = await api('POST', '/api/links', { token, body: { url } });
  return body;
}

// Shared state across tests
let token1;
let link;
let linkId;
let analyticsData;
let token2;

describe('Job-7: Analytics API Endpoints', () => {
  before(async () => {
    // Register user and create a link
    token1 = await registerAndGetToken(uniqueEmail());
    link = await createLink(token1, 'https://example.com/analytics-test');
    linkId = link.id;
    const encodedEmoji = encodeURIComponent(link.emoji_code);

    // Generate 5 click events with varied headers
    // 2 clicks: iPhone + Twitter
    for (let i = 0; i < 2; i++) {
      await fetch(`${BASE_URL}/${encodedEmoji}`, {
        redirect: 'manual',
        headers: {
          'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS)',
          'Referer': 'https://twitter.com/post/123',
        },
      });
    }

    // 1 click: Windows + Facebook
    await fetch(`${BASE_URL}/${encodedEmoji}`, {
      redirect: 'manual',
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0)',
        'Referer': 'https://facebook.com/link',
      },
    });

    // 1 click: iPad + Slack
    await fetch(`${BASE_URL}/${encodedEmoji}`, {
      redirect: 'manual',
      headers: {
        'User-Agent': 'Mozilla/5.0 (iPad; CPU OS)',
        'Referer': 'https://slack.com/archives',
      },
    });

    // 1 click: Android + no Referer
    await fetch(`${BASE_URL}/${encodedEmoji}`, {
      redirect: 'manual',
      headers: {
        'User-Agent': 'Mozilla/5.0 (Linux; Android)',
      },
    });

    // Wait for BackgroundTasks to complete
    await new Promise(r => setTimeout(r, 2000));

    // Fetch analytics once for shared use
    const res = await api('GET', `/api/links/${linkId}/analytics`, { token: token1 });
    assert.equal(res.status, 200, `Analytics endpoint returned ${res.status}`);
    analyticsData = res.body;

    // Register second user for non-owner test
    token2 = await registerAndGetToken(uniqueEmail());
  });

  it('test_analytics_response_structure', () => {
    assert.equal(typeof analyticsData.total_clicks, 'number', 'total_clicks should be a number');
    assert.equal(typeof analyticsData.clicks_today, 'number', 'clicks_today should be a number');
    assert.equal(typeof analyticsData.unique_countries, 'number', 'unique_countries should be a number');
    assert.ok(Array.isArray(analyticsData.timeline), 'timeline should be an array');
    assert.ok(Array.isArray(analyticsData.referrers), 'referrers should be an array');
    assert.ok(Array.isArray(analyticsData.devices), 'devices should be an array');
    assert.ok(Array.isArray(analyticsData.countries), 'countries should be an array');
  });

  it('test_analytics_total_clicks', () => {
    assert.ok(analyticsData.total_clicks >= 5, `total_clicks should be >= 5, got ${analyticsData.total_clicks}`);
  });

  it('test_analytics_clicks_today', () => {
    assert.ok(analyticsData.clicks_today >= 5, `clicks_today should be >= 5, got ${analyticsData.clicks_today}`);
  });

  it('test_analytics_referrer_classification', () => {
    const referrers = analyticsData.referrers;
    const findReferrer = (name) => referrers.find(r =>
      (r.source || r.referrer || r.name || '').toLowerCase().includes(name.toLowerCase())
    );

    const twitter = findReferrer('twitter');
    const facebook = findReferrer('facebook');
    const slack = findReferrer('slack');
    const direct = findReferrer('direct');

    assert.ok(twitter, `Should have Twitter referrer, got: ${JSON.stringify(referrers)}`);
    assert.ok(facebook, `Should have Facebook referrer, got: ${JSON.stringify(referrers)}`);
    assert.ok(slack, `Should have Slack referrer, got: ${JSON.stringify(referrers)}`);
    assert.ok(direct, `Should have Direct referrer, got: ${JSON.stringify(referrers)}`);

    const getCount = (entry) => entry.clicks || entry.count || entry.value || 0;
    assert.equal(getCount(twitter), 2, `Twitter should have 2 clicks, got ${getCount(twitter)}`);
    assert.equal(getCount(facebook), 1, `Facebook should have 1 click, got ${getCount(facebook)}`);
    assert.equal(getCount(slack), 1, `Slack should have 1 click, got ${getCount(slack)}`);
    assert.equal(getCount(direct), 1, `Direct should have 1 click, got ${getCount(direct)}`);
  });

  it('test_analytics_device_classification', () => {
    const devices = analyticsData.devices;
    const deviceNames = devices.map(d => (d.device || d.type || d.name || '').toLowerCase());

    assert.ok(
      deviceNames.some(d => d.includes('mobile')),
      `Should have Mobile device, got: ${JSON.stringify(devices)}`
    );
    assert.ok(
      deviceNames.some(d => d.includes('desktop')),
      `Should have Desktop device, got: ${JSON.stringify(devices)}`
    );
    assert.ok(
      deviceNames.some(d => d.includes('tablet')),
      `Should have Tablet device, got: ${JSON.stringify(devices)}`
    );
  });

  it('test_analytics_timeline', () => {
    const timeline = analyticsData.timeline;
    assert.ok(timeline.length > 0, 'timeline should have entries');

    const today = new Date().toISOString().slice(0, 10);
    for (const entry of timeline) {
      assert.ok(typeof entry.date === 'string', `date should be a string, got ${typeof entry.date}`);
      assert.match(entry.date, /^\d{4}-\d{2}-\d{2}$/, `date should be YYYY-MM-DD, got ${entry.date}`);
      assert.equal(typeof entry.clicks, 'number', `clicks should be a number, got ${typeof entry.clicks}`);
    }

    const todayEntry = timeline.find(e => e.date === today);
    assert.ok(todayEntry, `Should have entry for today (${today}), got dates: ${timeline.map(e => e.date)}`);
    assert.ok(todayEntry.clicks >= 5, `Today's clicks should be >= 5, got ${todayEntry.clicks}`);
  });

  it('test_analytics_non_owner_403', async () => {
    const { status } = await api('GET', `/api/links/${linkId}/analytics`, { token: token2 });
    assert.equal(status, 403, `Non-owner should get 403, got ${status}`);
  });

  it('test_analytics_no_auth_401', async () => {
    const { status } = await api('GET', `/api/links/${linkId}/analytics`);
    assert.ok(status === 401 || status === 403, `No auth should get 401 or 403, got ${status}`);
  });

  it('test_analytics_nonexistent_link_404', async () => {
    const fakeId = crypto.randomUUID();
    const { status } = await api('GET', `/api/links/${fakeId}/analytics`, { token: token1 });
    assert.equal(status, 404, `Nonexistent link should get 404, got ${status}`);
  });
});
