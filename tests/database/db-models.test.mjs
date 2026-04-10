import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '../..');

/**
 * Helper: run a SQL query via docker compose exec and return the result as text.
 * Uses psql with --csv for easy parsing. Collapses multiline queries to single line.
 */
function psql(query) {
  const singleLine = query.replace(/\s+/g, ' ').trim();
  return execSync(
    `docker compose exec -T postgres psql -U emojink -d emojink --csv -c ${JSON.stringify(singleLine)}`,
    { cwd: ROOT, encoding: 'utf-8', stdio: ['pipe', 'pipe', 'pipe'] }
  ).trim();
}

/**
 * Helper: parse CSV output from psql into array of objects.
 */
function parseCsv(csv) {
  const lines = csv.split('\n');
  if (lines.length < 2) return [];
  const headers = lines[0].split(',');
  return lines.slice(1).map(line => {
    const values = line.split(',');
    const obj = {};
    headers.forEach((h, i) => { obj[h.trim()] = (values[i] || '').trim(); });
    return obj;
  });
}

/**
 * Helper: get column info for a table from information_schema.
 */
function getColumns(tableName) {
  const csv = psql(`
    SELECT column_name, data_type, character_maximum_length, is_nullable, column_default
    FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = '${tableName}'
    ORDER BY ordinal_position
  `);
  return parseCsv(csv);
}

/**
 * Helper: get table constraints (PK, UNIQUE, FK).
 */
function getConstraints(tableName) {
  const csv = psql(`
    SELECT tc.constraint_name, tc.constraint_type, kcu.column_name,
           ccu.table_name AS foreign_table_name, ccu.column_name AS foreign_column_name
    FROM information_schema.table_constraints tc
    JOIN information_schema.key_column_usage kcu
      ON tc.constraint_name = kcu.constraint_name AND tc.table_schema = kcu.table_schema
    LEFT JOIN information_schema.constraint_column_usage ccu
      ON tc.constraint_name = ccu.constraint_name AND tc.table_schema = ccu.table_schema
    WHERE tc.table_schema = 'public' AND tc.table_name = '${tableName}'
    ORDER BY tc.constraint_type, kcu.column_name
  `);
  return parseCsv(csv);
}

/**
 * Helper: get indexes for a table.
 */
function getIndexes(tableName) {
  const csv = psql(`
    SELECT indexname, indexdef
    FROM pg_indexes
    WHERE schemaname = 'public' AND tablename = '${tableName}'
    ORDER BY indexname
  `);
  return parseCsv(csv);
}

// ============================================================
// Test 1: Alembic migration creates tables
// ============================================================
describe('Job-2: Alembic migration creates tables', () => {
  it('tables users, links, click_events exist in public schema', () => {
    const csv = psql(`
      SELECT table_name
      FROM information_schema.tables
      WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
      ORDER BY table_name
    `);
    const tables = parseCsv(csv).map(r => r.table_name);

    assert.ok(tables.includes('users'), 'users table should exist');
    assert.ok(tables.includes('links'), 'links table should exist');
    assert.ok(tables.includes('click_events'), 'click_events table should exist');
  });

  it('alembic_version table exists (migration was applied)', () => {
    const csv = psql(`
      SELECT table_name
      FROM information_schema.tables
      WHERE table_schema = 'public' AND table_name = 'alembic_version'
    `);
    const tables = parseCsv(csv).map(r => r.table_name);
    assert.ok(tables.includes('alembic_version'), 'alembic_version table should exist');
  });
});

// ============================================================
// Test 2: Users table schema
// ============================================================
describe('Job-2: Users table schema', () => {
  let columns;
  let constraints;

  before(() => {
    columns = getColumns('users');
    constraints = getConstraints('users');
  });

  it('has id column as UUID primary key', () => {
    const col = columns.find(c => c.column_name === 'id');
    assert.ok(col, 'id column should exist');
    assert.equal(col.data_type, 'uuid', 'id should be UUID type');

    const pk = constraints.find(c => c.constraint_type === 'PRIMARY KEY' && c.column_name === 'id');
    assert.ok(pk, 'id should be a primary key');
  });

  it('has email column as VARCHAR(255) UNIQUE NOT NULL', () => {
    const col = columns.find(c => c.column_name === 'email');
    assert.ok(col, 'email column should exist');
    assert.equal(col.data_type, 'character varying', 'email should be VARCHAR');
    assert.equal(col.character_maximum_length, '255', 'email max length should be 255');
    assert.equal(col.is_nullable, 'NO', 'email should be NOT NULL');

    const uq = constraints.find(c => c.constraint_type === 'UNIQUE' && c.column_name === 'email');
    assert.ok(uq, 'email should have UNIQUE constraint');
  });

  it('has password_hash column as VARCHAR(255) NOT NULL', () => {
    const col = columns.find(c => c.column_name === 'password_hash');
    assert.ok(col, 'password_hash column should exist');
    assert.equal(col.data_type, 'character varying', 'password_hash should be VARCHAR');
    assert.equal(col.character_maximum_length, '255', 'password_hash max length should be 255');
    assert.equal(col.is_nullable, 'NO', 'password_hash should be NOT NULL');
  });

  it('has created_at column as TIMESTAMP NOT NULL with server default', () => {
    const col = columns.find(c => c.column_name === 'created_at');
    assert.ok(col, 'created_at column should exist');
    assert.match(col.data_type, /timestamp/, 'created_at should be TIMESTAMP type');
    assert.equal(col.is_nullable, 'NO', 'created_at should be NOT NULL');
    assert.ok(col.column_default, 'created_at should have a server default');
  });
});

// ============================================================
// Test 3: Links table schema
// ============================================================
describe('Job-2: Links table schema', () => {
  let columns;
  let constraints;
  let indexes;

  before(() => {
    columns = getColumns('links');
    constraints = getConstraints('links');
    indexes = getIndexes('links');
  });

  it('has id column as UUID primary key', () => {
    const col = columns.find(c => c.column_name === 'id');
    assert.ok(col, 'id column should exist');
    assert.equal(col.data_type, 'uuid', 'id should be UUID type');

    const pk = constraints.find(c => c.constraint_type === 'PRIMARY KEY' && c.column_name === 'id');
    assert.ok(pk, 'id should be a primary key');
  });

  it('has user_id column as UUID FK to users.id NOT NULL', () => {
    const col = columns.find(c => c.column_name === 'user_id');
    assert.ok(col, 'user_id column should exist');
    assert.equal(col.data_type, 'uuid', 'user_id should be UUID type');
    assert.equal(col.is_nullable, 'NO', 'user_id should be NOT NULL');

    const fk = constraints.find(c => c.constraint_type === 'FOREIGN KEY' && c.column_name === 'user_id');
    assert.ok(fk, 'user_id should have FK constraint');
    assert.equal(fk.foreign_table_name, 'users', 'FK should reference users table');
    assert.equal(fk.foreign_column_name, 'id', 'FK should reference users.id');
  });

  it('has emoji_code column as VARCHAR(20) UNIQUE NOT NULL with index', () => {
    const col = columns.find(c => c.column_name === 'emoji_code');
    assert.ok(col, 'emoji_code column should exist');
    assert.equal(col.data_type, 'character varying', 'emoji_code should be VARCHAR');
    assert.equal(col.character_maximum_length, '20', 'emoji_code max length should be 20');
    assert.equal(col.is_nullable, 'NO', 'emoji_code should be NOT NULL');

    // Check for unique index
    const idx = indexes.find(i => i.indexname === 'ix_links_emoji_code');
    assert.ok(idx, 'ix_links_emoji_code index should exist');
    assert.match(idx.indexdef, /UNIQUE/, 'emoji_code index should be UNIQUE');
  });

  it('has original_url column as TEXT NOT NULL', () => {
    const col = columns.find(c => c.column_name === 'original_url');
    assert.ok(col, 'original_url column should exist');
    assert.equal(col.data_type, 'text', 'original_url should be TEXT');
    assert.equal(col.is_nullable, 'NO', 'original_url should be NOT NULL');
  });

  it('has click_count column as INTEGER with default 0', () => {
    const col = columns.find(c => c.column_name === 'click_count');
    assert.ok(col, 'click_count column should exist');
    assert.equal(col.data_type, 'integer', 'click_count should be INTEGER');
    assert.ok(col.column_default, 'click_count should have a default');
  });

  it('has expires_at column as TIMESTAMP nullable', () => {
    const col = columns.find(c => c.column_name === 'expires_at');
    assert.ok(col, 'expires_at column should exist');
    assert.match(col.data_type, /timestamp/, 'expires_at should be TIMESTAMP');
    assert.equal(col.is_nullable, 'YES', 'expires_at should be nullable');
  });

  it('has created_at column as TIMESTAMP NOT NULL', () => {
    const col = columns.find(c => c.column_name === 'created_at');
    assert.ok(col, 'created_at column should exist');
    assert.match(col.data_type, /timestamp/, 'created_at should be TIMESTAMP');
    assert.equal(col.is_nullable, 'NO', 'created_at should be NOT NULL');
  });
});

// ============================================================
// Test 4: Click events table schema
// ============================================================
describe('Job-2: Click events table schema', () => {
  let columns;
  let constraints;
  let indexes;

  before(() => {
    columns = getColumns('click_events');
    constraints = getConstraints('click_events');
    indexes = getIndexes('click_events');
  });

  it('has id column as UUID primary key', () => {
    const col = columns.find(c => c.column_name === 'id');
    assert.ok(col, 'id column should exist');
    assert.equal(col.data_type, 'uuid', 'id should be UUID type');

    const pk = constraints.find(c => c.constraint_type === 'PRIMARY KEY' && c.column_name === 'id');
    assert.ok(pk, 'id should be a primary key');
  });

  it('has link_id column as UUID FK to links.id NOT NULL with index', () => {
    const col = columns.find(c => c.column_name === 'link_id');
    assert.ok(col, 'link_id column should exist');
    assert.equal(col.data_type, 'uuid', 'link_id should be UUID type');
    assert.equal(col.is_nullable, 'NO', 'link_id should be NOT NULL');

    const fk = constraints.find(c => c.constraint_type === 'FOREIGN KEY' && c.column_name === 'link_id');
    assert.ok(fk, 'link_id should have FK constraint');
    assert.equal(fk.foreign_table_name, 'links', 'FK should reference links table');
    assert.equal(fk.foreign_column_name, 'id', 'FK should reference links.id');

    const idx = indexes.find(i => i.indexname === 'ix_click_events_link_id');
    assert.ok(idx, 'ix_click_events_link_id index should exist');
  });

  it('has clicked_at column as TIMESTAMP NOT NULL with index', () => {
    const col = columns.find(c => c.column_name === 'clicked_at');
    assert.ok(col, 'clicked_at column should exist');
    assert.match(col.data_type, /timestamp/, 'clicked_at should be TIMESTAMP');
    assert.equal(col.is_nullable, 'NO', 'clicked_at should be NOT NULL');

    const idx = indexes.find(i => i.indexname === 'ix_click_events_clicked_at');
    assert.ok(idx, 'ix_click_events_clicked_at index should exist');
  });

  it('has ip_address column as VARCHAR(45) nullable', () => {
    const col = columns.find(c => c.column_name === 'ip_address');
    assert.ok(col, 'ip_address column should exist');
    assert.equal(col.data_type, 'character varying', 'ip_address should be VARCHAR');
    assert.equal(col.character_maximum_length, '45', 'ip_address max length should be 45');
    assert.equal(col.is_nullable, 'YES', 'ip_address should be nullable');
  });

  it('has user_agent column as TEXT nullable', () => {
    const col = columns.find(c => c.column_name === 'user_agent');
    assert.ok(col, 'user_agent column should exist');
    assert.equal(col.data_type, 'text', 'user_agent should be TEXT');
    assert.equal(col.is_nullable, 'YES', 'user_agent should be nullable');
  });

  it('has referrer column as TEXT nullable', () => {
    const col = columns.find(c => c.column_name === 'referrer');
    assert.ok(col, 'referrer column should exist');
    assert.equal(col.data_type, 'text', 'referrer should be TEXT');
    assert.equal(col.is_nullable, 'YES', 'referrer should be nullable');
  });

  it('has country column as VARCHAR(2) nullable', () => {
    const col = columns.find(c => c.column_name === 'country');
    assert.ok(col, 'country column should exist');
    assert.equal(col.data_type, 'character varying', 'country should be VARCHAR');
    assert.equal(col.character_maximum_length, '2', 'country max length should be 2');
    assert.equal(col.is_nullable, 'YES', 'country should be nullable');
  });
});

// ============================================================
// Test 5: get_db yields working session (via backend container)
// ============================================================
describe('Job-2: get_db yields working session', () => {
  it('async session connects and executes a query', () => {
    // Run a Python script inside the backend container to test get_db
    const result = execSync(
      `docker compose exec -T backend python -c "
import asyncio
from app.database import get_db

async def test():
    gen = get_db()
    session = await gen.__anext__()
    result = await session.execute(__import__('sqlalchemy').text('SELECT 1 AS val'))
    row = result.fetchone()
    assert row[0] == 1, f'Expected 1, got {row[0]}'
    try:
        await gen.__anext__()
    except StopAsyncIteration:
        pass
    print('OK')

asyncio.run(test())
"`,
      { cwd: ROOT, encoding: 'utf-8', stdio: ['pipe', 'pipe', 'pipe'] }
    ).trim();

    assert.equal(result, 'OK', 'get_db should yield a working session');
  });

  it('async session can query users table', () => {
    const result = execSync(
      `docker compose exec -T backend python -c "
import asyncio
from app.database import get_db
from sqlalchemy import text

async def test():
    gen = get_db()
    session = await gen.__anext__()
    result = await session.execute(text('SELECT count(*) FROM users'))
    count = result.scalar()
    assert isinstance(count, int), f'Expected int, got {type(count)}'
    try:
        await gen.__anext__()
    except StopAsyncIteration:
        pass
    print('OK')

asyncio.run(test())
"`,
      { cwd: ROOT, encoding: 'utf-8', stdio: ['pipe', 'pipe', 'pipe'] }
    ).trim();

    assert.equal(result, 'OK', 'get_db session should be able to query users table');
  });
});

// ============================================================
// Test 6: DATABASE_URL configured in docker-compose
// ============================================================
describe('Job-2: DATABASE_URL in docker-compose', () => {
  it('backend service has DATABASE_URL environment variable', () => {
    const config = execSync('docker compose config', {
      cwd: ROOT,
      encoding: 'utf-8',
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    // Verify DATABASE_URL is set for the backend service
    assert.match(config, /DATABASE_URL/, 'docker-compose config should contain DATABASE_URL');
  });

  it('DATABASE_URL points to postgres service with asyncpg driver', () => {
    const dcFile = readFileSync(resolve(ROOT, 'docker-compose.yml'), 'utf-8');
    assert.match(dcFile, /DATABASE_URL.*postgresql\+asyncpg:\/\//,
      'DATABASE_URL should use postgresql+asyncpg:// driver');
    assert.match(dcFile, /DATABASE_URL.*@postgres/,
      'DATABASE_URL should point to postgres service host');
  });

  it('postgres service credentials match DATABASE_URL', () => {
    const dcFile = readFileSync(resolve(ROOT, 'docker-compose.yml'), 'utf-8');

    // Extract DB name, user, password from postgres service env
    assert.match(dcFile, /POSTGRES_DB:\s*emojink/, 'POSTGRES_DB should be emojink');
    assert.match(dcFile, /POSTGRES_USER:\s*emojink/, 'POSTGRES_USER should be emojink');
    assert.match(dcFile, /POSTGRES_PASSWORD:\s*emojink/, 'POSTGRES_PASSWORD should be emojink');

    // Verify DATABASE_URL uses these credentials
    assert.match(dcFile, /DATABASE_URL.*emojink:emojink@postgres.*\/emojink/,
      'DATABASE_URL should use matching credentials');
  });
});
