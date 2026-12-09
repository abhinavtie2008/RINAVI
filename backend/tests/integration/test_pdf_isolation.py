"""Uploads with the PDF parser in a killable child process (the production default)."""

import sys
import time

import pytest
from httpx import ASGITransport, AsyncClient, Cookies

from app.core.config import get_settings
from app.main import app
from app.modules.documents import pdf_worker
from app.modules.documents.extraction import PAGE_LIMIT
from tests.factories import make_multipage_pdf, make_text_pdf

API = "/api/v1"


@pytest.fixture(autouse=True)
def isolated_parsing(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(get_settings(), "pdf_parse_isolated", True)


def make_client() -> AsyncClient:
    return AsyncClient(
        transport=ASGITransport(app=app), base_url="http://test", cookies=Cookies()
    )


async def _upload_pdf(content: bytes) -> dict:
    async with make_client() as client:
        signed_in = await client.post(
            f"{API}/auth/dev-signin", json={"email": "citizen@example.com"}
        )
        assert signed_in.status_code == 200
        granted = await client.post(
            f"{API}/consent/grants", json={"purpose": "documents.processing"}
        )
        assert granted.status_code == 201
        response = await client.post(
            f"{API}/vault/documents",
            files={"file": ("income.pdf", content, "application/pdf")},
        )
        assert response.status_code == 201
        return response.json()


def _command_that(code: str):
    return lambda *_args, **_kwargs: [sys.executable, "-c", code]


async def test_a_real_pdf_is_parsed_in_the_child_and_its_fields_are_extracted() -> None:
    body = await _upload_pdf(
        make_text_pdf(
            [
                "Applicant Name: Asha Devi",
                "Annual Income: Rs. 1,20,000",
                "Address: 14, Nehru Colony, Example Nagar",
            ]
        )
    )

    assert body["status"] == "processed"
    assert body["classification"] == "income"
    assert body["note"] is None


async def test_the_page_limit_is_enforced_inside_the_child() -> None:
    pages = [[f"Page {n}"] for n in range(PAGE_LIMIT + 1)]

    body = await _upload_pdf(make_multipage_pdf(pages))

    assert body["status"] == "needs_attention"
    assert body["note"] == "page_limit_exceeded"


async def test_a_parse_that_never_finishes_is_killed_and_the_upload_still_answers(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(
        pdf_worker, "worker_command", _command_that("import time; time.sleep(120)")
    )
    monkeypatch.setattr(pdf_worker, "hard_timeout_seconds", lambda: 1.0)

    started = time.monotonic()
    body = await _upload_pdf(make_text_pdf(["Applicant Name: Asha Devi"]))

    assert body["status"] == "needs_attention"
    assert body["note"] == "parse_timeout"
    assert time.monotonic() - started < 30


async def test_a_child_that_dies_is_reported_without_a_stack_trace(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(pdf_worker, "worker_command", _command_that("import sys; sys.exit(9)"))

    body = await _upload_pdf(make_text_pdf(["Applicant Name: Asha Devi"]))

    assert body["status"] == "needs_attention"
    assert body["note"] == "extraction_failed: ParserCrashed"


async def test_a_parser_error_keeps_its_class_name_in_the_note(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(
        pdf_worker,
        "worker_command",
        _command_that("import json; print(json.dumps({'error': 'PdfReadError'}))"),
    )

    body = await _upload_pdf(make_text_pdf(["Applicant Name: Asha Devi"]))

    assert body["note"] == "extraction_failed: PdfReadError"


async def test_a_file_that_is_not_a_pdf_fails_the_same_way_as_in_process() -> None:
    # Starts with the PDF magic so it is accepted as a PDF, then pypdf rejects it.
    body = await _upload_pdf(b"%PDF-1.4 this is not a real document")

    assert body["status"] == "needs_attention"
    assert body["note"].startswith("extraction_failed: ")
    assert "this is not a real document" not in body["note"]
