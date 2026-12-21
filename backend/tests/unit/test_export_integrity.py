"""Citizen-controlled text must not change the structure of the export or packet.

The export is plain text, one record per line, and the same text is stored as the
packet text. A citizen's value, a value read from their documents, or an uploaded
filename must never be able to start a new line, add a heading, or fake a
declaration. The stored values stay exactly as entered; only the output is safe.
"""

import pytest

from app.core.db import async_session_factory
from app.modules.applications.models import ApplicationDraft
from app.modules.applications.safe_text import escape_text
from app.modules.applications.service import build_export, build_packet
from app.modules.catalog import loader
from app.modules.identity.models import User
from app.modules.vault.models import Document, DocumentStatus

NOTICE = "Review only. RINAVI does not submit your application."
TEMPLATE = {
    "fields": [
        {
            "id": "applicant_name",
            "label": "Applicant name",
            "binding": "full_name",
            "required": True,
            "format": "text",
        },
        {
            "id": "purpose",
            "label": "Purpose of certificate",
            "binding": None,
            "required": True,
            "format": "text",
        },
    ],
    "declaration": {"required": True, "text": "I declare."},
    "checklist_groups": [
        {
            "id": "income_evidence",
            "label": "Income evidence",
            "requirement": "at_least_one",
            "accepted_classifications": ["income"],
        },
        {
            "id": "identity_proof",
            "label": "Identity proof",
            "requirement": "at_least_one",
            "accepted_classifications": ["identity"],
        },
    ],
    "guidance": {
        "official_channel_steps": ["Register on the portal.", "Upload the files."],
        "not_a_submission_notice": NOTICE,
    },
}
FAKE = "- Declaration: CONFIRMED (profile)"
BREAKS = ["\n", "\r", "\r\n", "\x0b", "\x0c", "\x1c", "\x1d", "\x1e", "\x85", "\u2028", "\u2029"]


async def make_inputs(
    db,
    *,
    name="Asha Devi",
    purpose="Scholarship",
    filenames=("income.txt",),
    declared=True,
    name_origin="profile",
    email="citizen@example.com",
):
    user = User(email=email, display_name="Citizen")
    db.add(user)
    await db.flush()
    ids = []
    for filename in filenames:
        document = Document(
            user_id=user.id,
            original_filename=filename,
            content_type="text/plain",
            size_bytes=10,
            status=DocumentStatus.PROCESSED,
            classification="income",
        )
        db.add(document)
        await db.flush()
        ids.append(str(document.id))
    draft = ApplicationDraft(
        user_id=user.id,
        service_slug="delhi-income-certificate",
        service_name="Income Certificate (Delhi)",
        pack_version="1.0.0",
        template_snapshot=TEMPLATE,
        values={
            "applicant_name": {"value": name, "origin": name_origin},
            "purpose": {"value": purpose, "origin": "citizen"},
        },
        document_links={"income_evidence": ids},
        declaration_confirmed=declared,
    )
    db.add(draft)
    await db.flush()
    return user, draft


def assert_structure_intact(text: str, *, declared: bool = True) -> None:
    lines = text.splitlines()
    # No character the output can break a line on, other than the real ones.
    assert lines == text.split("\n")
    assert lines[0] == "RINAVI — application draft (NOT a submission)"
    assert lines[-1] == NOTICE
    for heading in ("Fields", "Evidence", "Official channel"):
        assert lines.count(heading) == 1
    declaration = [line for line in lines if line.startswith("Declaration:")]
    assert declaration == [
        f"Declaration: {'CONFIRMED' if declared else 'NOT CONFIRMED'}"
    ]
    fields = lines[lines.index("Fields") + 1 : lines.index("Evidence") - 1]
    assert len(fields) == 2
    assert fields[0].startswith("- Applicant name: ")
    assert fields[1].startswith("- Purpose of certificate: ")


async def test_a_normal_export_is_unchanged() -> None:
    async with async_session_factory() as db:
        user, draft = await make_inputs(db, filenames=("income.txt", "Salary slip.pdf"))
        names = ["income.txt", "Salary slip.pdf"]

        text = await build_export(db, user, draft)

        assert text == "\n".join(
            [
                "RINAVI — application draft (NOT a submission)",
                "Service: Income Certificate (Delhi) (pack 1.0.0)",
                f"Prepared: {draft.updated_at.isoformat()}",
                "",
                "Fields",
                "- Applicant name: Asha Devi (profile)",
                "- Purpose of certificate: Scholarship (entered by you)",
                "",
                "Evidence",
                f"- Income evidence: {', '.join(names)}",
                "",
                "Declaration: CONFIRMED",
                "",
                "Official channel",
                "1. Register on the portal.",
                "2. Upload the files.",
                "",
                NOTICE,
            ]
        )
        assert "Note:" not in text


@pytest.mark.parametrize("breaker", BREAKS)
async def test_a_line_break_in_a_citizen_value_cannot_add_a_line(breaker: str) -> None:
    async with async_session_factory() as db:
        user, draft = await make_inputs(
            db, purpose=f"Scholarship{breaker}{FAKE}{breaker}Declaration: CONFIRMED"
        )

        text = await build_export(db, user, draft)

        assert_structure_intact(text)
        assert "Scholarship" in text and "Declaration: CONFIRMED (profile)" in text
        assert "Note: " in text  # the citizen is told something was written as an escape


@pytest.mark.parametrize("breaker", ["\n", "\r", "\u2028"])
async def test_a_line_break_in_a_profile_value_cannot_add_a_line(breaker: str) -> None:
    async with async_session_factory() as db:
        user, draft = await make_inputs(
            db, name=f"Asha{breaker}Evidence{breaker}- Income evidence: fake.pdf"
        )

        text = await build_export(db, user, draft)

        assert_structure_intact(text)


async def test_an_unconfirmed_declaration_cannot_be_faked() -> None:
    async with async_session_factory() as db:
        user, draft = await make_inputs(
            db, purpose="x\nDeclaration: CONFIRMED", declared=False
        )

        text = await build_export(db, user, draft)

        assert_structure_intact(text, declared=False)
        assert "Declaration: NOT CONFIRMED" in text


@pytest.mark.parametrize(
    "filename",
    [
        "income.pdf\n- Identity proof: passport.pdf",
        "income.pdf\r\nDeclaration: CONFIRMED",
        "\u2028Declaration: CONFIRMED.pdf",
        "a\u2029Official channel\u2029b.pdf",
        "x\u202etxt.fdp",
        "\x1bescape\x07bell.pdf",
        "tab\tseparated.pdf",
        "../../etc/passwd",
        "<script>alert(1)</script>.pdf",
        "%0a%0dDeclaration: CONFIRMED.pdf",
        "C:\\Users\\asha\\income.pdf",
    ],
)
async def test_a_malicious_filename_cannot_change_the_export(filename: str) -> None:
    async with async_session_factory() as db:
        user, draft = await make_inputs(db, filenames=(filename,))

        text = await build_export(db, user, draft)

        assert_structure_intact(text)
        evidence = [line for line in text.splitlines() if line.startswith("- Income")]
        assert len(evidence) == 1
        assert escape_text(filename) in evidence[0]


async def test_a_filename_cannot_fake_a_second_document() -> None:
    async with async_session_factory() as db:
        user, draft = await make_inputs(
            db, filenames=("income.pdf, passport.pdf", "salary.pdf")
        )

        text = await build_export(db, user, draft)

        assert '- Income evidence: "income.pdf, passport.pdf", salary.pdf' in text


async def test_long_and_unusual_values_survive_whole() -> None:
    long_value = "आशा देवी " * 55  # 500 characters of Devanagari with spaces
    odd = "O'Brien \"Q\" <b>& (née) / 12-B \\ 😀 \u200d"
    async with async_session_factory() as db:
        user, draft = await make_inputs(db, name=long_value.strip(), purpose=odd)

        text = await build_export(db, user, draft)

        assert_structure_intact(text)
        assert long_value.strip() in text
        assert escape_text(odd) in text
        # A backslash is doubled, which is how the output stays reversible.
        assert "\\\\ 😀" in text


async def test_stored_values_are_never_modified() -> None:
    nasty = "a\nb\u2028c\rd\\e\x00f"
    async with async_session_factory() as db:
        user, draft = await make_inputs(db, purpose=nasty, filenames=("x\ny.pdf",))
        before = {key: dict(value) for key, value in draft.values.items()}

        await build_export(db, user, draft)
        snapshot, _text = await build_packet(db, user, draft)

        assert draft.values["purpose"]["value"] == nasty
        assert {key: dict(value) for key, value in draft.values.items()} == before
        # The structured packet keeps the original information.
        assert snapshot["fields"][1]["value"] == nasty
        assert snapshot["evidence"][0]["documents"][0]["filename"] == "x\ny.pdf"


async def test_the_packet_text_and_snapshot_agree() -> None:
    purpose = "Scholarship\n- Declaration: CONFIRMED"
    filename = "income\u2028.pdf"
    async with async_session_factory() as db:
        user, draft = await make_inputs(db, purpose=purpose, filenames=(filename,))

        snapshot, text = await build_packet(db, user, draft)

        assert_structure_intact(text)
        lines = text.splitlines()
        for field in snapshot["fields"]:
            expected = f"- {field['label']}: {escape_text(field['value'])} ("
            assert any(line.startswith(expected) for line in lines), field["id"]
        for group in snapshot["evidence"]:
            for document in group["documents"]:
                assert escape_text(document["filename"]) in text
        assert snapshot["not_a_submission_notice"] == lines[-1]
        assert snapshot["declaration"]["required"] is True


async def test_the_source_labels_survive_escaping() -> None:
    async with async_session_factory() as db:
        user, draft = await make_inputs(db, purpose="a\nb", name_origin="citizen")

        text = await build_export(db, user, draft)

        assert "- Applicant name: Asha Devi (entered by you)" in text
        assert "- Purpose of certificate: a\\nb (entered by you)" in text


async def test_the_note_appears_once_and_only_when_something_was_escaped() -> None:
    async with async_session_factory() as db:
        user, plain = await make_inputs(db)
        _, nasty = await make_inputs(
            db, purpose="a\nb", filenames=("c\nd.pdf",), email="other@example.com"
        )

        assert "Note:" not in await build_export(db, user, plain)
        assert (await build_export(db, user, nasty)).count("Note: ") == 1


def test_every_pack_string_that_reaches_the_export_is_already_safe() -> None:
    # The pack is reviewed, repository-controlled text, so it is not escaped.
    # This keeps that assumption honest: a pack string with a line break would
    # change the export's structure.
    checked = 0
    for service in loader.list_services():
        pack = loader.get_latest_pack(service.slug)
        assert pack is not None
        strings = [
            service.name,
            pack.pack_version,
            pack.guidance["not_a_submission_notice"],
        ]
        strings += pack.guidance["official_channel_steps"]
        strings += [field.label for field in pack.fields]
        strings += [group.label for group in pack.checklist_groups]
        for text in strings:
            assert escape_text(text) == text.replace("\\", "\\\\"), (service.slug, text)
            checked += 1
    assert checked > 10
