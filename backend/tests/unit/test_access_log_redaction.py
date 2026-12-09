"""The redaction filter must keep uvicorn's access log working while it redacts."""

import io
import logging
from collections.abc import Iterator

import pytest
from uvicorn.logging import AccessFormatter

from app.core.logging import RedactingFilter

ACCESS_FORMAT = '%(client_addr)s - "%(request_line)s" %(status_code)s'


@pytest.fixture
def access_log() -> Iterator[tuple[logging.Logger, io.StringIO]]:
    stream = io.StringIO()
    handler = logging.StreamHandler(stream)
    handler.setFormatter(AccessFormatter(ACCESS_FORMAT, use_colors=False))
    handler.addFilter(RedactingFilter())
    logger = logging.getLogger("uvicorn.access")
    saved = (logger.handlers[:], logger.propagate, logger.level)
    logger.handlers = [handler]
    logger.propagate = False
    logger.setLevel(logging.INFO)
    try:
        yield logger, stream
    finally:
        logger.handlers, logger.propagate = saved[0], saved[1]
        logger.setLevel(saved[2])


def _request(logger: logging.Logger, path: str, status: int = 200) -> None:
    logger.info('%s - "%s %s HTTP/%s" %d', "127.0.0.1:5000", "GET", path, "1.1", status)


def test_access_line_is_written_with_its_fields(access_log) -> None:
    logger, stream = access_log

    _request(logger, "/api/v1/health", 200)

    assert stream.getvalue().strip() == '127.0.0.1:5000 - "GET /api/v1/health HTTP/1.1" 200 OK'


def test_an_email_in_the_query_string_is_redacted_in_the_access_line(access_log) -> None:
    logger, stream = access_log

    _request(logger, "/api/v1/x?email=citizen@example.com")

    written = stream.getvalue()
    assert "citizen@example.com" not in written
    assert "[REDACTED]" in written
    assert "GET /api/v1/x?email=" in written


def test_a_twelve_digit_number_in_the_path_is_redacted(access_log) -> None:
    logger, stream = access_log

    _request(logger, "/api/v1/lookup/123456789012")

    written = stream.getvalue()
    assert "/api/v1/lookup/" in written
    assert "123456789012" not in written


def test_the_status_code_stays_a_number_for_the_formatter(access_log) -> None:
    logger, stream = access_log
    record_args: list[object] = []

    class Capture(logging.Handler):
        def emit(self, record: logging.LogRecord) -> None:
            record_args.append(record.args)

    capture = Capture()
    capture.addFilter(RedactingFilter())
    logger.addHandler(capture)

    _request(logger, "/api/v1/health", 404)

    assert record_args == [("127.0.0.1:5000", "GET", "/api/v1/health", "1.1", 404)]
    assert "404" in stream.getvalue()


def test_other_loggers_are_still_flattened_and_redacted() -> None:
    record = logging.LogRecord(
        "app.something", logging.ERROR, __file__, 1, "bad value %s", ("a@b.com",), None
    )

    assert RedactingFilter().filter(record)

    assert record.args == ()
    assert record.msg == "bad value [REDACTED]"
