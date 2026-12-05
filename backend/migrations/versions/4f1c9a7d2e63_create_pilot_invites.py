"""create pilot invites

Revision ID: 4f1c9a7d2e63
Revises: c3f1a7d42b58
Create Date: 2026-12-05 12:00:00.000000

The pilot sign-in mode (#103, D10) stores only the SHA-256 digest of a
single-use token plus the session label, expiry, consumption and revocation
state. `user_id` is filled when the invite is consumed and cascades with the
account wipe; an invite not yet consumed has no user row, so the wipe removes
it by label. Audit rows are the surviving attribution record and carry the
label, never the token.
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = '4f1c9a7d2e63'
down_revision: Union[str, Sequence[str], None] = 'c3f1a7d42b58'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Upgrade schema."""
    op.create_table('pilot_invites',
    sa.Column('id', sa.Uuid(), nullable=False),
    sa.Column('label', sa.String(length=32), nullable=False),
    sa.Column('token_hash', sa.String(length=64), nullable=False),
    sa.Column('created_at', sa.DateTime(), nullable=False),
    sa.Column('expires_at', sa.DateTime(), nullable=False),
    sa.Column('consumed_at', sa.DateTime(), nullable=True),
    sa.Column('revoked_at', sa.DateTime(), nullable=True),
    sa.Column('user_id', sa.Uuid(), nullable=True),
    sa.ForeignKeyConstraint(['user_id'], ['users.id'], ondelete='CASCADE'),
    sa.PrimaryKeyConstraint('id')
    )
    op.create_index(op.f('ix_pilot_invites_label'), 'pilot_invites', ['label'], unique=False)
    op.create_index(op.f('ix_pilot_invites_token_hash'), 'pilot_invites', ['token_hash'], unique=True)
    op.create_index(op.f('ix_pilot_invites_user_id'), 'pilot_invites', ['user_id'], unique=False)


def downgrade() -> None:
    """Downgrade schema."""
    op.drop_index(op.f('ix_pilot_invites_user_id'), table_name='pilot_invites')
    op.drop_index(op.f('ix_pilot_invites_token_hash'), table_name='pilot_invites')
    op.drop_index(op.f('ix_pilot_invites_label'), table_name='pilot_invites')
    op.drop_table('pilot_invites')
