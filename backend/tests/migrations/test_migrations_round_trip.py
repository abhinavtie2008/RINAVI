"""A migration that only goes forward is half a migration.

`c3f1a7d42b58` rebuilds `consent_records` twice on SQLite — once to add the
CHECK and once to drop it — and batch mode renames tables on the way. This test
runs the downgrade and the upgrade again and compares the result with a
database that only ever went forward, so a broken `downgrade` or an
order-dependent rebuild fails here rather than on a rollback nobody tried.

The full chain cannot be taken to `base`: `b7e4f1a2c9d3` deletes legacy
Aadhaar rows and its downgrade is deliberately `pass`, because deleted data
cannot be reconstructed. The round trip therefore covers the revisions from
this migration down to its parent, which is the part that has a `downgrade`.
"""
import sqlite3
from pathlib import Path

import pytest
from alembic import command
from alembic.config import Config

_HEAD = "head"
_BEFORE = "b7e4f1a2c9d3"
_CONSTRAINT = "ck_consent_records_purpose"


def _alembic_config(db_path: Path) -> Config:
    cfg = Config("alembic.ini")
    cfg.set_main_option("script_location", str(Path("migrations")))
    cfg.set_main_option("sqlalchemy.url", f"sqlite+aiosqlite:///{db_path}")
    return cfg


def _snapshot(db_path: Path) -> dict[str, object]:
    """Everything a reviewer would notice: tables, columns, indexes and the SQL
    that defines each table, which is where a CHECK constraint lives."""
    conn = sqlite3.connect(db_path)
    try:
        tables = [
            row[0]
            for row in conn.execute(
                "SELECT name FROM sqlite_master WHERE type='table' "
                "AND name NOT LIKE 'sqlite_%' AND name <> 'alembic_version' "
                "ORDER BY name"
            )
        ]
        columns = {
            table: [
                (row[1], row[2], row[3], row[4], row[5])
                for row in conn.execute(f"PRAGMA table_info({table})")
            ]
            for table in tables
        }
        indexes = [
            (row[0], row[1], row[2])
            for row in conn.execute(
                "SELECT name, tbl_name, sql FROM sqlite_master "
                "WHERE type='index' AND sql IS NOT NULL ORDER BY name"
            )
        ]
        definitions = {
            row[0]: " ".join(str(row[1]).split())
            for row in conn.execute(
                "SELECT name, sql FROM sqlite_master WHERE type='table' "
                "AND name NOT LIKE 'sqlite_%' ORDER BY name"
            )
        }
        return {
            "tables": tables,
            "columns": columns,
            "indexes": indexes,
            "definitions": definitions,
        }
    finally:
        conn.close()


def _has_constraint(db_path: Path) -> bool:
    with sqlite3.connect(db_path) as conn:
        return _CONSTRAINT in str(
            conn.execute(
                "SELECT sql FROM sqlite_master WHERE name='consent_records'"
            ).fetchone()[0]
        )


def test_consent_check_survives_a_downgrade_and_upgrade(tmp_path: Path) -> None:
    straight = tmp_path / "straight.db"
    command.upgrade(_alembic_config(straight), _HEAD)
    expected = _snapshot(straight)

    round_trip = tmp_path / "round-trip.db"
    cfg = _alembic_config(round_trip)
    command.upgrade(cfg, _HEAD)
    assert _snapshot(round_trip) == expected

    command.downgrade(cfg, _BEFORE)
    assert not _has_constraint(round_trip), (
        "downgrade left the CHECK constraint behind, so the next upgrade would "
        "try to create it twice"
    )
    # Without the constraint a direct write succeeds again; this is what makes
    # the presence check above more than a string match. The row is removed
    # before upgrading: the rebuild copies every row through the new CHECK.
    with sqlite3.connect(round_trip) as conn:
        conn.execute(
            "INSERT INTO consent_records (id, user_id, purpose, policy_version, "
            "granted_at) VALUES (?, ?, ?, ?, ?)",
            ("00000000-0000-0000-0000-000000000001", "u", "not.a.purpose", "1.0", "now"),
        )
        conn.execute(
            "DELETE FROM consent_records WHERE purpose = 'not.a.purpose'"
        )

    command.upgrade(cfg, _HEAD)
    assert _has_constraint(round_trip)
    with sqlite3.connect(round_trip) as conn:
        with pytest.raises(sqlite3.IntegrityError):
            conn.execute(
                "INSERT INTO consent_records (id, user_id, purpose, "
                "policy_version, granted_at) VALUES (?, ?, ?, ?, ?)",
                (
                    "00000000-0000-0000-0000-000000000002",
                    "u",
                    "not.a.purpose",
                    "1.0",
                    "now",
                ),
            )

    # The rebuild must give back exactly the schema a straight upgrade has.
    assert _snapshot(round_trip) == expected


def test_upgrade_names_a_purpose_it_cannot_keep(tmp_path: Path) -> None:
    """Batch mode would fail with an opaque copy error; the migration's own
    check must name the value so the row can be triaged instead of guessed at."""
    db_path = tmp_path / "bad-data.db"
    cfg = _alembic_config(db_path)
    command.upgrade(cfg, _BEFORE)
    with sqlite3.connect(db_path) as conn:
        conn.execute(
            "INSERT INTO consent_records (id, user_id, purpose, policy_version, "
            "granted_at) VALUES (?, ?, ?, ?, ?)",
            ("00000000-0000-0000-0000-000000000003", "u", "marketing", "1.0", "now"),
        )

    with pytest.raises(RuntimeError, match=r"'marketing' \(1 rows\)"):
        command.upgrade(cfg, _HEAD)


def test_downgrade_refuses_to_truncate_a_large_sign_count(tmp_path: Path) -> None:
    """The counter column is 64-bit so a counter past 2**31 - 1 can be stored; the
    way back to 32 bits must stop and say so rather than cut a security counter."""
    db_path = tmp_path / "counter.db"
    cfg = _alembic_config(db_path)
    command.upgrade(cfg, _HEAD)
    with sqlite3.connect(db_path) as conn:
        conn.execute(
            "INSERT INTO credentials (id, user_id, credential_id, public_key, "
            "sign_count, created_at) VALUES (?, ?, ?, ?, ?, ?)",
            ("00000000-0000-0000-0000-000000000010", "u", "c", "k", 3_000_000_000, "now"),
        )

    with pytest.raises(RuntimeError, match=r"1 credential\(s\) hold a sign_count above"):
        command.downgrade(cfg, "-1")

    with sqlite3.connect(db_path) as conn:
        conn.execute("DELETE FROM credentials")
    command.downgrade(cfg, "-1")
    command.upgrade(cfg, _HEAD)
