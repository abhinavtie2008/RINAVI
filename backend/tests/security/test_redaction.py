import io
import logging
import logging.config
import sys
import time

from uvicorn.config import LOGGING_CONFIG

from app.core.db import async_session_factory
from app.core.logging import RedactingFilter, configure_logging
from app.core.redaction import REDACTED, redact, redact_text
from app.modules.audit.models import AuditEvent
from app.modules.audit.service import emit_audit
from app.modules.identity import service as identity_service


def test_redact_text_scrubs_email_and_digit_runs() -> None:
    assert (
        redact_text("mail citizen@example.com now")
        == "mail [REDACTED] now"
    )
    assert redact_text("aadhaar 123456789012 end") == "aadhaar [REDACTED] end"
    assert redact_text("phone 9876543210 end") == "phone [REDACTED] end"
    assert redact_text("aadhaar id123456789012 end") == "aadhaar id[REDACTED] end"


def test_redact_text_scrubs_grouped_aadhaar_numbers() -> None:
    # The extraction rules accept the grouped form printed on the card, so the
    # same form can reach a log through a field value or an exception.
    assert redact_text("aadhaar 1234 5678 9012 end") == "aadhaar [REDACTED] end"
    assert redact_text("aadhaar 1234-5678-9012 end") == "aadhaar [REDACTED] end"
    assert (
        redact_text("aadhaar 1234 5678 9012 34 end")
        == "aadhaar 1234 5678 9012 34 end"
    )


def test_redact_text_preserves_uuids_with_numeric_tails() -> None:
    # The final UUID group is 12 hex characters and can be all digits. Treating
    # it as an Aadhaar number made locker audit assertions flaky (~1 in 140).
    draft_id = "f978259c-642a-4a92-8011-053591020139"
    assert redact_text(f"draft {draft_id} saved") == f"draft {draft_id} saved"
    assert redact({"draft_id": draft_id}) == {"draft_id": draft_id}
    assert (
        redact_text(f"{draft_id} aadhaar 123456789012")
        == f"{draft_id} aadhaar [REDACTED]"
    )


def test_redact_text_preserves_sha256_digests() -> None:
    # Session rate-limit keys are "session:<sha256 hex>". A digest containing a
    # 12-digit run used to be partially redacted, which broke the correlation
    # key and made test_session_token_is_not_logged fail intermittently.
    digest = "012345678901" + "a" * 52
    assert len(digest) == 64
    assert redact_text(f"session:{digest}") == f"session:{digest}"
    assert (
        redact_text(f"session:{digest} aadhaar 123456789012")
        == f"session:{digest} aadhaar [REDACTED]"
    )


def test_redact_text_scrubs_multi_label_email_domains() -> None:
    assert (
        redact_text("mail citizen@mail.example.com now")
        == "mail [REDACTED] now"
    )


def test_redact_text_handles_long_unmatched_runs_quickly() -> None:
    start = time.perf_counter()
    assert redact_text("%" * 40_000) == "%" * 40_000
    assert redact_text("a" * 40_000) == "a" * 40_000
    assert redact_text("user@" + "a" * 40_000) == "user@" + "a" * 40_000
    assert time.perf_counter() - start < 2.0


def test_redact_text_redacts_each_email_non_overlapping() -> None:
    assert (
        redact_text("a@b.com x@y.in")
        == "[REDACTED] [REDACTED]"
    )
    assert redact_text("a@b.com@c.com") == "[REDACTED]@c.com"


def test_redact_text_preserves_trailing_punctuation() -> None:
    assert redact_text("mail citizen@example.com. now") == "mail [REDACTED]. now"


def test_redact_recurses_into_containers() -> None:
    payload = {
        "nested": ["contact citizen@example.com", {"x": 5}],
        "keep": 5,
    }
    assert redact(payload) == {"nested": ["contact [REDACTED]", {"x": 5}], "keep": 5}


def test_redact_scrubs_numeric_scalars() -> None:
    assert redact(123456789012) == REDACTED
    assert redact(9876543210) == REDACTED
    assert redact(5) == 5
    assert redact(98765432101) == REDACTED
    assert redact(-9876543210) == REDACTED


def test_redact_scrubs_identifying_dict_keys() -> None:
    # An email or an Aadhaar-shaped number used as a key identifies a person
    # exactly as the same text does as a value.
    assert redact({"citizen@example.com": "ok", "plain": 1}) == {
        REDACTED: "ok",
        "plain": 1,
    }
    assert redact({"1234 5678 9012": "x"}) == {REDACTED: "x"}
    assert redact({123456789012: "x"}) == {REDACTED: "x"}
    assert redact({"outer": {"a@b.co": [1, {"9876543210": 2}]}}) == {
        "outer": {REDACTED: [1, {REDACTED: 2}]}
    }


def test_redact_keeps_both_values_when_two_keys_redact_to_the_same_text() -> None:
    result = redact({"a@b.co": 1, "c@d.co": 2, "e@f.co": 3})

    assert isinstance(result, dict)
    assert sorted(result.values()) == [1, 2, 3]
    assert set(result) == {REDACTED, f"{REDACTED}#2", f"{REDACTED}#3"}


def test_redact_leaves_ordinary_keys_alone() -> None:
    payload = {
        "method": "passkey",
        "count": 2,
        "ratio": 0.5,
        "id": "0f8fad5b-d9cb-469f-a165-6ba9d5c8e001",
    }

    assert redact(payload) == payload


def test_redact_scrubs_float_scalars() -> None:
    assert redact(123456789012.0) == REDACTED
    assert redact(9876543210.5) == REDACTED
    assert redact(-123456789012.25) == REDACTED
    assert redact(0.5) == 0.5
    assert redact(3.14159) == 3.14159
    assert redact(True) is True


def test_redacting_filter_scrubs_message_and_args() -> None:
    record = logging.LogRecord(
        name="test",
        level=logging.INFO,
        pathname=__file__,
        lineno=1,
        msg="user %s uploaded",
        args=("citizen@example.com",),
        exc_info=None,
    )
    assert RedactingFilter().filter(record) is True
    assert record.msg == "user [REDACTED] uploaded"
    assert record.args == ()


def test_redacting_filter_scrubs_embedded_pii_in_message() -> None:
    record = logging.LogRecord(
        name="test",
        level=logging.INFO,
        pathname=__file__,
        lineno=1,
        msg="user citizen@example.com uploaded",
        args=None,
        exc_info=None,
    )
    assert RedactingFilter().filter(record) is True
    assert record.msg == "user [REDACTED] uploaded"


def test_redacting_filter_scrubs_exception_tracebacks() -> None:
    try:
        raise ValueError("contact citizen@example.com and 123456789012 leaked")
    except ValueError:
        exc_info = sys.exc_info()
    record = logging.LogRecord(
        name="test",
        level=logging.ERROR,
        pathname=__file__,
        lineno=1,
        msg="processing failed",
        args=None,
        exc_info=exc_info,
    )
    assert RedactingFilter().filter(record) is True
    assert record.exc_info is None
    assert record.exc_text is not None
    assert "citizen@example.com" not in record.exc_text
    assert "123456789012" not in record.exc_text
    assert "[REDACTED]" in record.exc_text

    rendered = logging.Formatter("%(message)s").format(record)
    assert "citizen@example.com" not in rendered
    assert "123456789012" not in rendered
    assert "[REDACTED]" in rendered


def test_redacting_filter_preserves_ids_in_tracebacks() -> None:
    draft_id = "f978259c-642a-4a92-8011-053591020139"
    digest = "012345678901" + "a" * 52
    try:
        raise ValueError(f"draft {draft_id} failed for session:{digest}")
    except ValueError:
        exc_info = sys.exc_info()
    record = logging.LogRecord(
        name="test",
        level=logging.ERROR,
        pathname=__file__,
        lineno=1,
        msg="processing failed",
        args=None,
        exc_info=exc_info,
    )
    assert RedactingFilter().filter(record) is True
    assert record.exc_text is not None
    assert draft_id in record.exc_text
    assert f"session:{digest}" in record.exc_text


def test_redacting_filter_scrubs_stack_info() -> None:
    record = logging.LogRecord(
        name="test",
        level=logging.INFO,
        pathname=__file__,
        lineno=1,
        msg="boom",
        args=None,
        exc_info=None,
        sinfo='  File "x.py", line 1, citizen@example.com leaked',
    )
    assert RedactingFilter().filter(record) is True
    assert record.stack_info is not None
    assert "citizen@example.com" not in record.stack_info
    assert "[REDACTED]" in record.stack_info


async def test_emit_audit_redacts_details() -> None:
    async with async_session_factory() as db:
        user = await identity_service.get_or_create_user(db, "citizen@example.com")
        await db.commit()

        event = await emit_audit(
            db,
            actor_user_id=user.id,
            action="document.uploaded",
            resource_type="document",
            resource_id="doc-1",
            # Allowlisted keys (app/modules/audit/details.py) holding identifying values:
            # the allowlist decides the keys, redaction still decides the values.
            details={"content_type": "citizen@example.com", "size_bytes": 123456789012},
        )
        await db.commit()

        fetched = await db.get(AuditEvent, event.id)
        assert fetched is not None
        assert fetched.details == {
            "content_type": "[REDACTED]",
            "size_bytes": "[REDACTED]",
        }


async def test_audit_event_survives_actor_deletion_with_null_actor() -> None:
    async with async_session_factory() as db:
        user = await identity_service.get_or_create_user(db, "citizen@example.com")
        await db.commit()

        event = await emit_audit(
            db,
            actor_user_id=user.id,
            action="account.deleted",
            resource_type="user",
            resource_id=str(user.id),
        )
        await db.commit()

        await db.delete(user)
        await db.commit()

    # Fetch in a fresh session: the deleting session's identity map still
    # caches the event with its pre-delete actor_user_id.
    async with async_session_factory() as db2:
        fetched = await db2.get(AuditEvent, event.id)
        assert fetched is not None
        assert fetched.actor_user_id is None


def test_configure_logging_applies_level() -> None:
    configure_logging("debug")
    assert logging.getLogger().level == logging.DEBUG


def test_uvicorn_exception_tracebacks_are_redacted() -> None:
    # Uvicorn logs unhandled exceptions through its own loggers, whose
    # handlers do not propagate to the root handler. Without a filter on
    # those handlers the production traceback path leaks PII.
    logging.config.dictConfig(LOGGING_CONFIG)
    configure_logging("INFO")

    uvicorn_logger = logging.getLogger("uvicorn")
    handler = next(
        candidate
        for candidate in uvicorn_logger.handlers
        if isinstance(candidate, logging.StreamHandler)
    )
    capture = io.StringIO()
    original_stream = handler.stream
    handler.setStream(capture)
    try:
        raise ValueError("contact citizen@example.com and 123456789012 leaked")
    except ValueError:
        logging.getLogger("uvicorn.error").error(
            "Exception in ASGI application", exc_info=True
        )
    finally:
        handler.setStream(original_stream)

    rendered = capture.getvalue()
    assert "Exception in ASGI application" in rendered
    assert "citizen@example.com" not in rendered
    assert "123456789012" not in rendered
    assert "[REDACTED]" in rendered


def test_configure_logging_filters_every_uvicorn_handler() -> None:
    logging.config.dictConfig(LOGGING_CONFIG)
    configure_logging("INFO")

    for name in ("uvicorn", "uvicorn.access"):
        for handler in logging.getLogger(name).handlers:
            assert any(isinstance(f, RedactingFilter) for f in handler.filters)
