import asyncio
from logging.config import fileConfig

from alembic import context
from sqlalchemy import pool
from sqlalchemy.engine import Connection
from sqlalchemy.ext.asyncio import async_engine_from_config

from app.core.config import get_settings
from app.core.db import Base

config = context.config
if not config.get_main_option("sqlalchemy.url"):
    config.set_main_option("sqlalchemy.url", get_settings().database_url)

if config.config_file_name is not None:
    # disable_existing_loggers=False: otherwise an in-process `alembic
    # upgrade` (e.g. from tests) silently disables every app logger.
    fileConfig(config.config_file_name, disable_existing_loggers=False)

target_metadata = Base.metadata

# Every model module must be imported here. Alembic only sees the metadata of
# modules this process imports, so a missing import makes `--autogenerate`
# propose dropping that model's table. `tests/test_migrations.py` guards this.
from app.modules.identity.models import Credential, PilotInvite, Session, User  # noqa: F401
from app.modules.consent.models import ConsentRecord  # noqa: F401
from app.modules.audit.models import AuditEvent  # noqa: F401
from app.modules.vault.models import Document  # noqa: F401
from app.modules.documents.models import ExtractedField  # noqa: F401
from app.modules.profile.models import ProfileValue  # noqa: F401
from app.modules.applications.models import ApplicationDraft  # noqa: F401
from app.modules.locker.models import ApplicationCase, CaseEvent  # noqa: F401


def run_migrations_offline() -> None:
    url = config.get_main_option("sqlalchemy.url")
    context.configure(
        url=url,
        target_metadata=target_metadata,
        literal_binds=True,
        dialect_opts={"paramstyle": "named"},
    )

    with context.begin_transaction():
        context.run_migrations()


def do_run_migrations(connection: Connection) -> None:
    context.configure(
        connection=connection,
        target_metadata=target_metadata,
        compare_type=True,
        compare_server_default=True,
    )

    with context.begin_transaction():
        context.run_migrations()


async def run_async_migrations() -> None:
    connectable = async_engine_from_config(
        config.get_section(config.config_ini_section, {}),
        prefix="sqlalchemy.",
        poolclass=pool.NullPool,
    )

    async with connectable.connect() as connection:
        await connection.run_sync(do_run_migrations)

    await connectable.dispose()


def run_migrations_online() -> None:
    asyncio.run(run_async_migrations())


if context.is_offline_mode():
    run_migrations_offline()
else:
    run_migrations_online()
