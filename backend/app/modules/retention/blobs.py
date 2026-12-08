"""Orphaned-blob scan: the filesystem half of the retention pass.

Plain blocking stdlib code with no database, so it can be tested on its own.
`runner.sweep_blobs` supplies the set of (user, document) pairs that have a row.
"""

import os
import re
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from pathlib import Path

DEFAULT_BLOB_GRACE = timedelta(hours=1)

_UUID = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$")
_BLOB_SUFFIX = ".bin"


@dataclass(frozen=True)
class BlobReport:
    orphaned: int  # files with no document row, past the grace period
    bytes: int  # their combined size
    too_new: int  # no row yet, but younger than the grace period: left alone
    unrecognised: int  # not <uuid>/<uuid>.bin (or a symlink): left alone
    failed: int  # an orphan that could not be removed
    rows_without_blob: int  # document rows whose file is missing: counted only
    dry_run: bool

    def lines(self) -> list[str]:
        verb = "would delete" if self.dry_run else "deleted"
        removed = self.orphaned - self.failed if not self.dry_run else self.orphaned
        return [
            f"orphaned blobs {verb}: {removed} ({self.bytes} bytes)",
            f"blobs left alone: too_new={self.too_new} unrecognised={self.unrecognised}",
            f"document rows without a blob (not touched): {self.rows_without_blob}",
        ] + ([f"orphaned blobs that could not be removed: {self.failed}"] if self.failed else [])


def _is_uuid(name: str) -> bool:
    return bool(_UUID.match(name))


def scan_blobs(
    root: Path,
    known: set[tuple[str, str]],
    *,
    now: datetime,
    grace: timedelta,
    dry_run: bool,
) -> BlobReport:
    """The filesystem half of `sweep_blobs`: plain blocking code, no database.

    `known` is every (user uuid, document uuid) that has a row. Only
    `<root>/<user uuid>/<document uuid>.bin` is ever deleted, and only a
    regular file: a symlink is never followed or removed.
    """
    orphaned = freed = too_new = unrecognised = failed = 0
    seen: set[tuple[str, str]] = set()
    if root.is_dir():
        for user_dir in sorted(os.scandir(root), key=lambda e: e.name):
            if user_dir.is_symlink() or not user_dir.is_dir() or not _is_uuid(user_dir.name):
                unrecognised += 1
                continue
            for entry in sorted(os.scandir(user_dir.path), key=lambda e: e.name):
                stem = entry.name.removesuffix(_BLOB_SUFFIX)
                if (
                    entry.is_symlink()
                    or not entry.is_file(follow_symlinks=False)
                    or not entry.name.endswith(_BLOB_SUFFIX)
                    or not _is_uuid(stem)
                ):
                    unrecognised += 1
                    continue
                key = (user_dir.name, stem)
                if key in known:
                    seen.add(key)
                    continue
                info = entry.stat(follow_symlinks=False)
                modified = datetime.fromtimestamp(info.st_mtime, tz=UTC).replace(tzinfo=None)
                if now - modified < grace:
                    too_new += 1
                    continue
                orphaned += 1
                freed += info.st_size
                if dry_run:
                    continue
                try:
                    os.unlink(entry.path)
                except OSError:
                    failed += 1
            if not dry_run:
                try:
                    # Succeeds only when the directory is empty.
                    os.rmdir(user_dir.path)
                except OSError:
                    pass
    without_blob = sum(
        1
        for user, document in known - seen
        if not os.path.isfile(root / user / f"{document}{_BLOB_SUFFIX}")
    )
    return BlobReport(
        orphaned=orphaned,
        bytes=freed,
        too_new=too_new,
        unrecognised=unrecognised,
        failed=failed,
        rows_without_blob=without_blob,
        dry_run=dry_run,
    )
