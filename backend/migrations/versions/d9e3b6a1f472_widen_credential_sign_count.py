"""widen credentials.sign_count to 64 bits

Revision ID: d9e3b6a1f472
Revises: 4f1c9a7d2e63
Create Date: 2026-12-11 10:00:00.000000

A WebAuthn signature counter is an unsigned 32-bit number, and some
authenticators seed it from the clock. PostgreSQL's INTEGER stops at
2147483647, so a counter beyond that made the sign-in fail with a database
error that SQLite (which stores any integer) could never show. BIGINT holds the
whole range.

Batch mode is needed for SQLite, which rebuilds the table. `downgrade` narrows
the column again, and refuses to do so while a stored counter would not fit:
the migration must not silently truncate a security counter.
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op


# revision identifiers, used by Alembic.
revision: str = 'd9e3b6a1f472'
down_revision: Union[str, Sequence[str], None] = '4f1c9a7d2e63'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

INT32_MAX = 2**31 - 1


def upgrade() -> None:
    with op.batch_alter_table('credentials') as batch_op:
        batch_op.alter_column(
            'sign_count',
            existing_type=sa.Integer(),
            type_=sa.BigInteger(),
            existing_nullable=False,
        )


def downgrade() -> None:
    too_large = op.get_bind().execute(
        sa.text(f"SELECT COUNT(*) FROM credentials WHERE sign_count > {INT32_MAX}")
    ).scalar_one()
    if too_large:
        raise RuntimeError(
            f"{too_large} credential(s) hold a sign_count above {INT32_MAX}, which "
            "a 32-bit column cannot store. Triage those rows before downgrading; a "
            "migration must not truncate a security counter."
        )
    with op.batch_alter_table('credentials') as batch_op:
        batch_op.alter_column(
            'sign_count',
            existing_type=sa.BigInteger(),
            type_=sa.Integer(),
            existing_nullable=False,
        )
