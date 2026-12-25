"""Guards in scripts/g7_backup_rehearsal.py that must hold on the operator's drive.

The rehearsal itself needs PostgreSQL and a running application, so it is run
by hand and recorded in docs/evaluation/. These tests cover the parts that
decide what it may touch or delete.
"""

import importlib.util
import tarfile
from pathlib import Path

import pytest


def _load():
    path = Path(__file__).resolve().parents[3] / "scripts" / "g7_backup_rehearsal.py"
    spec = importlib.util.spec_from_file_location("g7_backup_rehearsal", path)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


script = _load()


def test_destroy_set_removes_only_what_the_drill_wrote(tmp_path: Path) -> None:
    set_dir = tmp_path / "g7-drill-1"
    set_dir.mkdir()
    for name in ("db.dump", "vault.tar.gz", "storage.key", "manifest.json"):
        (set_dir / name).write_bytes(b"x")
    stranger = set_dir / "somebody-elses-notes.txt"
    stranger.write_text("keep me")

    leftovers = script.destroy_set(set_dir)

    assert stranger.read_text() == "keep me"
    assert leftovers == [str(set_dir)]  # the directory stays because it is not empty
    assert sorted(p.name for p in set_dir.iterdir()) == ["somebody-elses-notes.txt"]


def test_destroy_set_removes_the_directory_when_only_the_drill_files_are_in_it(
    tmp_path: Path,
) -> None:
    set_dir = tmp_path / "g7-drill-2"
    set_dir.mkdir()
    (set_dir / "storage.key").write_bytes(b"k")

    assert script.destroy_set(set_dir) == []
    assert not set_dir.exists()


def test_database_host_must_be_loopback() -> None:
    with pytest.raises(script.Drill, match="not loopback"):
        script.Pg("postgresql+asyncpg://u:p@db.example.com:5432/rinavi")
    assert script.Pg("postgresql+asyncpg://u:p@127.0.0.1:5432/rinavi").port == "5432"


def test_database_names_are_checked_before_they_reach_sql() -> None:
    pg = script.Pg("postgresql+asyncpg://u:p@127.0.0.1:5432/rinavi")
    for name in ('x"; DROP DATABASE rinavi; --', "Rinavi", "1abc", ""):
        with pytest.raises(script.Drill, match="unsafe database name"):
            pg.create(name)
        with pytest.raises(script.Drill, match="unsafe database name"):
            pg.drop(name)


def test_archive_helpers_produce_damage_a_restore_must_notice(tmp_path: Path) -> None:
    vault = tmp_path / "vault" / "user"
    vault.mkdir(parents=True)
    (vault / "doc.bin").write_bytes(b"RINAVI-BLOB-1\x00sealed-bytes")

    names = script.tar_vault(tmp_path / "vault", tmp_path / "ok.tar.gz")
    script.tar_vault(tmp_path / "vault", tmp_path / "tampered.tar.gz", tamper_blob=True)
    script.tar_vault(tmp_path / "vault", tmp_path / "half.tar.gz", half=True)

    assert names == ["user/doc.bin"]

    def read(path: Path) -> bytes:
        with tarfile.open(path, "r:gz") as tar:
            member = tar.extractfile("user/doc.bin")
            assert member is not None
            return member.read()

    original = read(tmp_path / "ok.tar.gz")
    altered = read(tmp_path / "tampered.tar.gz")
    assert altered != original
    assert altered[:-1] == original[:-1]  # exactly the last byte, the AES-GCM tag
    with pytest.raises((tarfile.TarError, EOFError)):
        read(tmp_path / "half.tar.gz")
    # extraction stays inside the target directory
    with tarfile.open(tmp_path / "ok.tar.gz", "r:gz") as tar:
        tar.extractall(tmp_path / "out", filter="data")
    assert (tmp_path / "out" / "user" / "doc.bin").read_bytes() == original


def test_context_refuses_dev_signin_and_missing_invites(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    key = tmp_path / "storage.key"
    key.write_text("not-a-real-key")
    monkeypatch.setenv("RINAVI_DATABASE_URL", "postgresql+asyncpg://u:p@127.0.0.1:5432/x")
    monkeypatch.setenv("RINAVI_STORAGE_DIR", str(tmp_path / "vault"))
    monkeypatch.setenv("RINAVI_STORAGE_ENCRYPTION_KEY_FILE", str(key))
    args = script.argparse.Namespace(
        python="python", restore_port=1, api_port=2, backup_root=str(tmp_path), label="X"
    )

    monkeypatch.setenv("RINAVI_PILOT_INVITES_ENABLED", "false")
    with pytest.raises(script.Drill, match="PILOT_INVITES_ENABLED"):
        script.Context(args)

    monkeypatch.setenv("RINAVI_PILOT_INVITES_ENABLED", "true")
    monkeypatch.setenv("RINAVI_DEV_SIGNIN_ENABLED", "true")
    with pytest.raises(script.Drill, match="DEV_SIGNIN_ENABLED"):
        script.Context(args)
