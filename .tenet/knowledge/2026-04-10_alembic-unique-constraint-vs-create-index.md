# alembic-unique-constraint-vs-create-index

type: knowledge
source_job: 5045f1b2-10a9-4254-b27b-1a15c93ebad7
job_name: alembic-migration-v2
confidence: implemented-and-tested
created: 2026-04-10T04:45:27.213Z

## Findings

- **rule**: Never pair sa.UniqueConstraint inside create_table with an explicit op.create_index(unique=True) on the same column
- **why**: Postgres automatically creates a unique btree index backing every UNIQUE constraint. Adding a second explicit index produces two identical unique btree indexes that double write amplification and waste storage while providing no benefit.
- **correct_pattern**: Use either the UniqueConstraint OR the create_index, not both. Prefer UniqueConstraint when declared at table-creation time — it's semantically clearer and the automatic index is named after the constraint.
- **how_to_apply**: When reviewing Alembic migrations, flag any pairing of UniqueConstraint(col) and create_index(col, unique=True) as a bug.
