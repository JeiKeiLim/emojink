import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '../..');

describe('Scaffold: Health endpoint', () => {
  it('GET /api/health returns 200 with {"status": "ok"}', async () => {
    // Start the backend server on a random port
    const { spawn } = await import('node:child_process');
    const port = 18787;

    const server = spawn('uvicorn', ['app.main:app', '--host', '127.0.0.1', '--port', String(port)], {
      cwd: resolve(ROOT, 'backend'),
      stdio: 'pipe',
    });

    // Wait for server to be ready
    await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        reject(new Error('Server did not start within 10s'));
      }, 10_000);

      server.stderr.on('data', (data) => {
        if (data.toString().includes('Started server process') || data.toString().includes('Uvicorn running')) {
          clearTimeout(timeout);
          resolve();
        }
      });

      server.on('error', (err) => {
        clearTimeout(timeout);
        reject(err);
      });
    });

    try {
      const res = await fetch(`http://127.0.0.1:${port}/api/health`);
      assert.equal(res.status, 200, 'Expected HTTP 200');
      const body = await res.json();
      assert.deepEqual(body, { status: 'ok' }, 'Expected body {"status": "ok"}');
    } finally {
      server.kill('SIGTERM');
    }
  });
});

describe('Scaffold: Frontend homepage', () => {
  it('page.tsx contains "Emojink" heading text', () => {
    const pagePath = resolve(ROOT, 'frontend/src/app/page.tsx');
    const content = readFileSync(pagePath, 'utf-8');

    assert.match(content, /Emojink/, 'page.tsx should contain "Emojink" text');
    assert.match(content, /Shorten your URLs with emoji power/, 'page.tsx should contain the subtitle');
  });

  it('page.tsx exports a default component', () => {
    const pagePath = resolve(ROOT, 'frontend/src/app/page.tsx');
    const content = readFileSync(pagePath, 'utf-8');

    assert.match(content, /export default function/, 'page.tsx should export a default function component');
  });
});

describe('Scaffold: Docker Compose config', () => {
  it('docker compose config exits with code 0', () => {
    const result = execSync('docker compose config', {
      cwd: ROOT,
      encoding: 'utf-8',
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    // Verify key services are present in the parsed config
    assert.match(result, /backend/, 'Config should contain backend service');
    assert.match(result, /frontend/, 'Config should contain frontend service');
    assert.match(result, /nginx/, 'Config should contain nginx service');
    assert.match(result, /postgres/, 'Config should contain postgres service');
    assert.match(result, /redis/, 'Config should contain redis service');
  });

  it('docker compose defines 5 services', () => {
    const result = execSync('docker compose config --services', {
      cwd: ROOT,
      encoding: 'utf-8',
    });

    const services = result.trim().split('\n').sort();
    assert.deepEqual(services, ['backend', 'frontend', 'nginx', 'postgres', 'redis'],
      'Should define exactly these 5 services');
  });
});

describe('Scaffold: Nginx proxy routing', () => {
  const nginxConf = readFileSync(resolve(ROOT, 'nginx/nginx.conf'), 'utf-8');

  it('routes /api/ to backend:8000', () => {
    // Check that there's an upstream block for backend on port 8000
    assert.match(nginxConf, /upstream\s+backend\s*\{[^}]*server\s+backend:8000/s,
      'Should define upstream backend on port 8000');

    // Check location /api/ proxies to backend
    assert.match(nginxConf, /location\s+\/api\/\s*\{[^}]*proxy_pass\s+http:\/\/backend/s,
      'Should proxy /api/ to http://backend');
  });

  it('routes / to frontend:3000', () => {
    // Check that there's an upstream block for frontend on port 3000
    assert.match(nginxConf, /upstream\s+frontend\s*\{[^}]*server\s+frontend:3000/s,
      'Should define upstream frontend on port 3000');

    // Check location / proxies to frontend
    assert.match(nginxConf, /location\s+\/\s*\{[^}]*proxy_pass\s+http:\/\/frontend/s,
      'Should proxy / to http://frontend');
  });

  it('preserves proxy headers', () => {
    assert.match(nginxConf, /proxy_set_header\s+Host/, 'Should set Host header');
    assert.match(nginxConf, /proxy_set_header\s+X-Real-IP/, 'Should set X-Real-IP header');
    assert.match(nginxConf, /proxy_set_header\s+X-Forwarded-For/, 'Should set X-Forwarded-For header');
    assert.match(nginxConf, /proxy_set_header\s+X-Forwarded-Proto/, 'Should set X-Forwarded-Proto header');
  });
});
