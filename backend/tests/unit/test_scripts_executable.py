"""Scripts that name an interpreter on their first line can be run as written.

The docstrings and runbooks show `scripts/<name>.py ...`. A script committed
with mode 100644 answers that with "permission denied" (exit 126) at the worst
moment, for instance a between-session wipe that never started.
"""

import os
from pathlib import Path

import pytest

SCRIPTS = Path(__file__).resolve().parents[3] / "scripts"


def _with_shebang() -> list[Path]:
    return sorted(
        path
        for path in SCRIPTS.glob("*.py")
        if path.read_bytes().startswith(b"#!")
    )


@pytest.mark.skipif(os.name == "nt", reason="the executable bit is a POSIX concept")
@pytest.mark.parametrize("script", _with_shebang(), ids=lambda path: path.name)
def test_a_script_with_a_shebang_is_executable(script: Path) -> None:
    assert os.access(script, os.X_OK), f"{script.name} has a shebang but is not executable"


def test_the_scripts_directory_was_found() -> None:
    assert len(_with_shebang()) >= 5
