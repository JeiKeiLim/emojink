# job-1-alembic-migration-v2-complete

type: journal
source_job: 5045f1b2-10a9-4254-b27b-1a15c93ebad7
job_name: alembic-migration-v2
created: 2026-04-10T04:45:21.679Z

## Findings

- **commits**: ["8cd7edc","842381e"]
- **attempts**: 2
- **first_attempt_outcome**: passed test critic + Playwright, failed code critic on redundant unique indexes
- **fix**: removed redundant op.create_index calls on user_profile.username and badges.slug; UniqueConstraint-backed indexes are sufficient
- **tests_passing**: 5/5 backend/tests/test_migration_v2.py
- **deviation_locked_in**: criteria_type VARCHAR(20) -> VARCHAR(30) because 'reaction_count_single' is 21 chars
- **side_discovery**: Pre-existing v1 frontend defects: signup redirect missing, analytics count selector broken. Not caused by migration; logged as task #7 for later jobs.
- **lesson**: When a SQLAlchemy UniqueConstraint is declared inside create_table(), do not additionally call op.create_index(unique=True) on the same column. The UniqueConstraint is already backed by an automatic unique btree index in Postgres.
