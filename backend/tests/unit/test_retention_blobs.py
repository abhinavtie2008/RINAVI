"""The orphaned-blob scan deletes only what it should, and says what it left."""

import os
import uuid
from datetime import UTC, datetime, timedelta
from pathlib import Path

from app.modules.retention.blobs import DEFAULT_BLOB_GRACE, scan_blobs

NOW = datetime(2026, 12, 8, 12, 0, 0)
OLD = NOW - timedelta(hours=5)
FRESH = NOW - timedelta(minutes=10)


def _blob(root: Path, user: str, document: str, *, mtime: datetime, size: int = 10) -> Path:
    path = root / user / f"{document}.bin"
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(b"x" * size)
    stamp = mtime.replace(tzinfo=UTC).timestamp()
    os.utime(path, (stamp, stamp))
    return path


def _scan(root: Path, known: set[tuple[str, str]], *, dry_run: bool = False):
    return scan_blobs(root, known, now=NOW, grace=DEFAULT_BLOB_GRACE, dry_run=dry_run)


def test_an_orphan_is_deleted_and_a_blob_with_a_row_is_kept(tmp_path: Path) -> None:
    user, kept, orphan = (str(uuid.uuid4()) for _ in range(3))
    keep_path = _blob(tmp_path, user, kept, mtime=OLD)
    orphan_path = _blob(tmp_path, user, orphan, mtime=OLD, size=7)

    report = _scan(tmp_path, {(user, kept)})

    assert (report.orphaned, report.bytes, report.failed) == (1, 7, 0)
    assert keep_path.exists()
    assert not orphan_path.exists()


def test_dry_run_counts_the_same_and_deletes_nothing(tmp_path: Path) -> None:
    user, orphan = str(uuid.uuid4()), str(uuid.uuid4())
    path = _blob(tmp_path, user, orphan, mtime=OLD, size=7)

    report = _scan(tmp_path, set(), dry_run=True)

    assert (report.orphaned, report.bytes, report.dry_run) == (1, 7, True)
    assert path.exists()
    assert "would delete" in report.lines()[0]


def test_a_file_younger_than_the_grace_period_is_an_upload_in_flight(tmp_path: Path) -> None:
    user, document = str(uuid.uuid4()), str(uuid.uuid4())
    path = _blob(tmp_path, user, document, mtime=FRESH)

    report = _scan(tmp_path, set())

    assert (report.orphaned, report.too_new) == (0, 1)
    assert path.exists()


def test_only_the_blob_layout_is_ever_deleted(tmp_path: Path) -> None:
    user = str(uuid.uuid4())
    stray = tmp_path / "notes.txt"
    stray.write_text("keep")
    odd_dir = tmp_path / "not-a-uuid"
    odd_dir.mkdir()
    (odd_dir / f"{uuid.uuid4()}.bin").write_bytes(b"x")
    wrong_name = tmp_path / user / "README.md"
    wrong_name.parent.mkdir()
    wrong_name.write_text("keep")
    wrong_suffix = tmp_path / user / f"{uuid.uuid4()}.tmp"
    wrong_suffix.write_bytes(b"x")
    not_a_document = tmp_path / user / "backup.bin"
    not_a_document.write_bytes(b"x")
    for path in (
        stray,
        wrong_name,
        wrong_suffix,
        not_a_document,
        odd_dir / next(odd_dir.iterdir()).name,
    ):
        stamp = OLD.replace(tzinfo=UTC).timestamp()
        os.utime(path, (stamp, stamp))

    report = _scan(tmp_path, set())

    assert report.orphaned == 0
    assert report.unrecognised == 5
    assert stray.exists() and wrong_name.exists() and wrong_suffix.exists()
    assert not_a_document.exists() and odd_dir.exists()


def test_a_symlink_is_never_followed_or_removed(tmp_path: Path) -> None:
    outside = tmp_path / "outside"
    outside.mkdir()
    victim = outside / "precious.txt"
    victim.write_text("keep")
    root = tmp_path / "vault"
    root.mkdir()
    user, document = str(uuid.uuid4()), str(uuid.uuid4())
    (root / user).mkdir()
    link = root / user / f"{document}.bin"
    link.symlink_to(victim)
    dir_link = root / str(uuid.uuid4())
    dir_link.symlink_to(outside, target_is_directory=True)

    report = _scan(root, set())

    assert report.orphaned == 0
    assert report.unrecognised == 2
    assert victim.read_text() == "keep"
    assert link.is_symlink() and dir_link.is_symlink()


def test_an_emptied_user_directory_is_removed_but_a_used_one_is_not(tmp_path: Path) -> None:
    gone, live = str(uuid.uuid4()), str(uuid.uuid4())
    document = str(uuid.uuid4())
    _blob(tmp_path, gone, str(uuid.uuid4()), mtime=OLD)
    _blob(tmp_path, live, document, mtime=OLD)

    _scan(tmp_path, {(live, document)})

    assert not (tmp_path / gone).exists()
    assert (tmp_path / live / f"{document}.bin").exists()


def test_a_document_row_without_a_file_is_counted_and_nothing_else(tmp_path: Path) -> None:
    user, document = str(uuid.uuid4()), str(uuid.uuid4())

    report = _scan(tmp_path, {(user, document)})

    assert report.rows_without_blob == 1
    assert report.orphaned == 0


def test_a_missing_storage_root_is_not_an_error(tmp_path: Path) -> None:
    report = _scan(tmp_path / "does-not-exist", set())

    assert (report.orphaned, report.unrecognised, report.rows_without_blob) == (0, 0, 0)


def test_a_second_pass_finds_nothing(tmp_path: Path) -> None:
    user = str(uuid.uuid4())
    _blob(tmp_path, user, str(uuid.uuid4()), mtime=OLD)
    _scan(tmp_path, set())

    again = _scan(tmp_path, set())

    assert (again.orphaned, again.bytes) == (0, 0)


def test_a_removal_that_fails_is_counted_and_does_not_stop_the_pass(
    tmp_path: Path, monkeypatch
) -> None:
    user = str(uuid.uuid4())
    first = _blob(tmp_path, user, str(uuid.UUID(int=1)), mtime=OLD)
    second = _blob(tmp_path, user, str(uuid.UUID(int=2)), mtime=OLD)
    real_unlink = os.unlink

    def flaky(path, *args, **kwargs):
        if str(path) == str(first):
            raise PermissionError("denied")
        return real_unlink(path, *args, **kwargs)

    monkeypatch.setattr("app.modules.retention.blobs.os.unlink", flaky)

    report = _scan(tmp_path, set())

    assert (report.orphaned, report.failed) == (2, 1)
    assert first.exists() and not second.exists()
    assert "could not be removed: 1" in report.lines()[-1]
    assert report.lines()[0].startswith("orphaned blobs deleted: 1 ")
