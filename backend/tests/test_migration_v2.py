"""Behavioral tests for the v2 social-iteration Alembic migration.

Verifies that running `alembic upgrade head` against a fresh database
creates every v2 table, seeds the 10 canonical badges, adds the new
`links` columns, backfills `user_profile` rows for pre-existing users,
and that `alembic downgrade -1` reverses cleanly.

Requires:
- DATABASE_URL env var pointing at a Postgres the test is allowed to
  administer (it creates/drops a dedicated `emojink_migtest` database).
- asyncpg (already in requirements.txt).
- alembic on PATH (already in requirements.txt).
"""

from __future__ import annotations

import asyncio
import os
import subprocess
import uuid
from pathlib import Path

import asyncpg
import pytest


EXPECTED_BADGE_SLUGS = {
    "first-link",
    "century-club",
    "viral",
    "mega-viral",
    "collector",
    "hoarder",
    "reaction-magnet",
    "crowd-pleaser",
    "reroll-junkie",
    "traffic-god",
}

EXPECTED_V2_TABLES = {"user_profile", "reactions", "badges", "user_badges"}

EXPECTED_LINKS_COLUMNS = {
    "destination_title",
    "destination_og_image",
    # Added by migration 20260410_02 — flagged when the creator exhausted
    # all rerolls on the candidate that produced this link.
    "created_with_max_reroll",
}

EXPECTED_USER_PROFILE_COLUMNS = {
    # Added by migration 20260410_02 — tracks when the user last saw their
    # badge list so the UI can surface newly-earned badges.
    "badges_last_seen_at",
}

BACKEND_DIR = Path(__file__).resolve().parents[1]


def _parse_database_url() -> tuple[str, str]:
    """Return (admin_dsn, test_db_name) derived from DATABASE_URL.

    DATABASE_URL points at the canonical app database (e.g. `emojink`).
    We connect to that host but use a dedicated `emojink_migtest` DB so
    the test can freely drop & recreate it without clobbering dev data.
    """
    raw = os.environ.get("DATABASE_URL")
    if not raw:
        pytest.skip("DATABASE_URL not set — migration test requires a live Postgres")

    # Strip SQLAlchemy driver prefix: `postgresql+asyncpg://...` -> `postgresql://...`
    if raw.startswith("postgresql+asyncpg://"):
        raw = "postgresql://" + raw[len("postgresql+asyncpg://") :]

    # Split off the db name, substitute our test db.
    head, _, _tail = raw.rpartition("/")
    admin_dsn = head + "/postgres"
    return admin_dsn, "emojink_migtest"


async def _recreate_test_db(admin_dsn: str, test_db: str) -> None:
    conn = await asyncpg.connect(admin_dsn)
    try:
        await conn.execute(f'DROP DATABASE IF EXISTS "{test_db}"')
        await conn.execute(f'CREATE DATABASE "{test_db}"')
    finally:
        await conn.close()


async def _drop_test_db(admin_dsn: str, test_db: str) -> None:
    conn = await asyncpg.connect(admin_dsn)
    try:
        await conn.execute(f'DROP DATABASE IF EXISTS "{test_db}"')
    finally:
        await conn.close()


def _test_db_url(admin_dsn: str, test_db: str, *, with_driver: bool) -> str:
    prefix = "postgresql+asyncpg://" if with_driver else "postgresql://"
    # admin_dsn ends with /postgres; replace with /test_db.
    base = admin_dsn.rsplit("/", 1)[0]
    # Also strip the original scheme off admin_dsn.
    base = base.split("://", 1)[1]
    return f"{prefix}{base}/{test_db}"


def _run_alembic(args: list[str], env_db_url: str) -> subprocess.CompletedProcess[str]:
    env = os.environ.copy()
    env["DATABASE_URL"] = env_db_url
    return subprocess.run(
        ["alembic", *args],
        cwd=str(BACKEND_DIR),
        env=env,
        capture_output=True,
        text=True,
        check=False,
    )


@pytest.fixture
def migrated_db():
    """Yield a freshly-migrated test DB DSN, cleaned up after the test."""
    admin_dsn, test_db = _parse_database_url()
    asyncio.run(_recreate_test_db(admin_dsn, test_db))

    async_url = _test_db_url(admin_dsn, test_db, with_driver=True)
    plain_url = _test_db_url(admin_dsn, test_db, with_driver=False)

    result = _run_alembic(["upgrade", "head"], async_url)
    assert result.returncode == 0, (
        f"alembic upgrade head failed:\nstdout={result.stdout}\nstderr={result.stderr}"
    )

    try:
        yield {
            "async_url": async_url,
            "plain_url": plain_url,
            "admin_dsn": admin_dsn,
            "test_db": test_db,
        }
    finally:
        asyncio.run(_drop_test_db(admin_dsn, test_db))


async def _fetch_table_names(dsn: str) -> set[str]:
    conn = await asyncpg.connect(dsn)
    try:
        rows = await conn.fetch(
            "SELECT tablename FROM pg_tables WHERE schemaname = 'public'"
        )
        return {row["tablename"] for row in rows}
    finally:
        await conn.close()


async def _fetch_column_names(dsn: str, table: str) -> set[str]:
    conn = await asyncpg.connect(dsn)
    try:
        rows = await conn.fetch(
            "SELECT column_name FROM information_schema.columns "
            "WHERE table_schema = 'public' AND table_name = $1",
            table,
        )
        return {row["column_name"] for row in rows}
    finally:
        await conn.close()


async def _fetch_badges(dsn: str) -> list[asyncpg.Record]:
    conn = await asyncpg.connect(dsn)
    try:
        return await conn.fetch(
            "SELECT slug, name, icon_emoji, criteria_type, threshold "
            "FROM badges ORDER BY slug"
        )
    finally:
        await conn.close()


def test_upgrade_creates_v2_tables(migrated_db):
    tables = asyncio.run(_fetch_table_names(migrated_db["plain_url"]))
    missing = EXPECTED_V2_TABLES - tables
    assert not missing, f"Missing v2 tables after upgrade: {missing}"


def test_upgrade_adds_links_columns(migrated_db):
    columns = asyncio.run(_fetch_column_names(migrated_db["plain_url"], "links"))
    missing = EXPECTED_LINKS_COLUMNS - columns
    assert not missing, f"Missing new links columns: {missing}"


def test_upgrade_adds_user_profile_columns(migrated_db):
    columns = asyncio.run(_fetch_column_names(migrated_db["plain_url"], "user_profile"))
    missing = EXPECTED_USER_PROFILE_COLUMNS - columns
    assert not missing, f"Missing new user_profile columns: {missing}"


def test_upgrade_seeds_ten_badges(migrated_db):
    badges = asyncio.run(_fetch_badges(migrated_db["plain_url"]))
    slugs = {b["slug"] for b in badges}
    assert slugs == EXPECTED_BADGE_SLUGS, (
        f"Seed badges mismatch.\nExpected: {EXPECTED_BADGE_SLUGS}\nGot: {slugs}"
    )
    assert len(badges) == 10

    by_slug = {b["slug"]: b for b in badges}
    # Spot-check the spec §F11 threshold table: first-link at 1,
    # century-club at 100 single-link clicks, traffic-god at 100k total.
    assert by_slug["first-link"]["criteria_type"] == "link_count"
    assert by_slug["first-link"]["threshold"] == 1
    assert by_slug["century-club"]["criteria_type"] == "link_clicks_single"
    assert by_slug["century-club"]["threshold"] == 100
    assert by_slug["traffic-god"]["criteria_type"] == "link_clicks_total"
    assert by_slug["traffic-god"]["threshold"] == 100_000
    assert by_slug["reroll-junkie"]["criteria_type"] == "reroll_maxed"

    # Every badge must have a non-empty icon_emoji (the UI renders it).
    for b in badges:
        assert b["icon_emoji"], f"badge {b['slug']} missing icon_emoji"


async def _insert_user(dsn: str, email: str) -> uuid.UUID:
    conn = await asyncpg.connect(dsn)
    try:
        row = await conn.fetchrow(
            "INSERT INTO users (email, password_hash) VALUES ($1, 'x') RETURNING id",
            email,
        )
        return row["id"]
    finally:
        await conn.close()


async def _fetch_profile(dsn: str, user_id: uuid.UUID) -> asyncpg.Record | None:
    conn = await asyncpg.connect(dsn)
    try:
        return await conn.fetchrow(
            "SELECT user_id, username, avatar_emoji, is_public, "
            "default_expiration, default_emoji_length "
            "FROM user_profile WHERE user_id = $1",
            user_id,
        )
    finally:
        await conn.close()


def test_backfill_creates_profile_for_preexisting_users():
    """Users that existed before the v2 migration get a default profile row.

    We simulate by: (a) running only the v1 migration, (b) inserting two
    users, (c) upgrading to head, (d) asserting both users have a profile.
    """
    admin_dsn, test_db = _parse_database_url()
    asyncio.run(_recreate_test_db(admin_dsn, test_db))
    async_url = _test_db_url(admin_dsn, test_db, with_driver=True)
    plain_url = _test_db_url(admin_dsn, test_db, with_driver=False)

    try:
        # Step to v1 only.
        r1 = _run_alembic(["upgrade", "92ea933d8176"], async_url)
        assert r1.returncode == 0, r1.stderr

        user_a = asyncio.run(_insert_user(plain_url, "legacy-a@example.test"))
        user_b = asyncio.run(_insert_user(plain_url, "legacy-b@example.test"))

        # Upgrade to head — backfill should run.
        r2 = _run_alembic(["upgrade", "head"], async_url)
        assert r2.returncode == 0, r2.stderr

        prof_a = asyncio.run(_fetch_profile(plain_url, user_a))
        prof_b = asyncio.run(_fetch_profile(plain_url, user_b))

        assert prof_a is not None, "legacy user A has no backfilled profile"
        assert prof_b is not None, "legacy user B has no backfilled profile"

        for prof in (prof_a, prof_b):
            assert prof["username"] is None  # nullable until claimed
            assert prof["avatar_emoji"] == "🎉"
            assert prof["is_public"] is True
            assert prof["default_expiration"] == "never"
            assert prof["default_emoji_length"] == 2
    finally:
        asyncio.run(_drop_test_db(admin_dsn, test_db))


def test_downgrade_reverses_v2_schema():
    """`alembic downgrade -1` drops every v2 table and links column."""
    admin_dsn, test_db = _parse_database_url()
    asyncio.run(_recreate_test_db(admin_dsn, test_db))
    async_url = _test_db_url(admin_dsn, test_db, with_driver=True)
    plain_url = _test_db_url(admin_dsn, test_db, with_driver=False)

    try:
        r1 = _run_alembic(["upgrade", "head"], async_url)
        assert r1.returncode == 0, r1.stderr

        # Sanity: v2 tables present after upgrade.
        tables = asyncio.run(_fetch_table_names(plain_url))
        assert EXPECTED_V2_TABLES <= tables

        # Downgrade all the way back to the last v1 revision so every v2
        # migration (social_iteration + the later badge-eval column add-ons)
        # is unwound. Using ``-1`` would only reverse the latest stacked
        # migration and leave the v2 tables in place.
        r2 = _run_alembic(["downgrade", "92ea933d8176"], async_url)
        assert r2.returncode == 0, (
            f"downgrade failed:\nstdout={r2.stdout}\nstderr={r2.stderr}"
        )

        tables_after = asyncio.run(_fetch_table_names(plain_url))
        still_present = EXPECTED_V2_TABLES & tables_after
        assert not still_present, f"downgrade left v2 tables behind: {still_present}"

        link_cols = asyncio.run(_fetch_column_names(plain_url, "links"))
        leftover = EXPECTED_LINKS_COLUMNS & link_cols
        assert not leftover, f"downgrade left v2 links columns behind: {leftover}"
    finally:
        asyncio.run(_drop_test_db(admin_dsn, test_db))
