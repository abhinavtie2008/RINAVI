"""add the consent purpose CHECK constraint

Revision ID: c3f1a7d42b58
Revises: b7e4f1a2c9d3
Create Date: 2026-12-02 10:00:00.000000

`consent_records` is the consent evidence a reviewer reads, and only the API
refused an unknown purpose (#134). The four values are written out here rather
than imported from the application: a migration must keep producing the same
schema after `purposes.py` changes. The model derives its CHECK text from
`CONSENT_PURPOSES`, so a fifth purpose without a new migration fails
`alembic check` in CI.

Batch mode is required: SQLite cannot add a CHECK constraint in place, so the
table is rebuilt. `downgrade` drops it again (rebuilding a second time), and
`tests/migrations/test_migrations_round_trip.py` runs that round trip.

A row that already stores an unknown purpose makes the rebuild fail. That is
the intended outcome — the row must be triaged by a person, not deleted by a
migration — but batch mode's copy error does not say which value is at fault,
so `upgrade` checks first and names the rows.
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op


# revision identifiers, used by Alembic.
revision: str = 'c3f1a7d42b58'
down_revision: Union[str, Sequence[str], None] = 'b7e4f1a2c9d3'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

CONSTRAINT = 'ck_consent_records_purpose'

# The four purposes of docs/compliance/data-map.md §4, in the order
# `CONSENT_PURPOSES` lists them.
PURPOSES = (
    'documents.processing',
    'profile.storage',
    'applications.preparation',
    'locker.tracking',
)


def _sql() -> str:
    return "purpose IN (" + ", ".join(f"'{purpose}'" for purpose in PURPOSES) + ")"


def upgrade() -> None:
    # Fail before the table rebuild, with the offending values named.
    invalid = op.get_bind().execute(
        sa.text(
            "SELECT purpose, COUNT(*) FROM consent_records "
            f"WHERE NOT ({_sql()}) GROUP BY purpose"
        )
    ).fetchall()
    if invalid:
        listed = ", ".join(f"{purpose!r} ({count} rows)" for purpose, count in invalid)
        raise RuntimeError(
            "consent_records holds purposes outside the documented four: "
            f"{listed}. Triage those rows before upgrading; a migration must "
            "not delete consent evidence."
        )
    with op.batch_alter_table('consent_records') as batch_op:
        batch_op.create_check_constraint(CONSTRAINT, _sql())


def downgrade() -> None:
    with op.batch_alter_table('consent_records') as batch_op:
        batch_op.drop_constraint(CONSTRAINT, type_='check')
