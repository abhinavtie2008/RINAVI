# Authoring a service pack

Status: draft for owner review. Written against `main` at `be19232`.

This is the guide the next analyst should be able to follow without asking us
questions. It turns a source-backed dossier into a candidate pack. It does not
publish a service and it does not replace the dossier.

Read it in this order: the source rule, the pack shape, the two JSON files, the
unknown/conflict rules, the tests, and the promotion gate.

## 1. The source rule comes before the schema

A pack is a set of claims. Every claim needs evidence that a stranger can
check. If the evidence is not there, the claim does not go in the pack.

| Evidence | How to cite it |
|---|---|
| Official department or portal page | Quote the sentence, give the URL, and give the date you read it. The date matters even when the page looks unchanged. |
| Official document (notification, circular, form, checklist PDF) | Give the document name, issue date, section or page, and URL. |
| Aggregator, news article, video, private how-to site | A lead to the primary page. Never the source in a dossier or a pack. |
| An existing RINAVI pack, the demo, an old dossier | A claim we already made. Not evidence. |

Rules that follow from the table:

- Record a read date for every page you use. `service.json` has only a source
  `title` and `url`; the dossier or session log is where the dates live. Link
  the pack to a dossier that carries them.
- Quote the exact wording when the wording is the fact: a declaration, a fee
  line, an eligibility line, a form label.
- Do not turn a search result into a fact. Open the official page or document.
- Do not use real citizen data, real document numbers, or screenshots of a
  citizen's account. Synthetic examples only.
- If two official pages disagree, write both down, say which one governs and
  why, and mark the conflict. Do not average them and do not keep the more
  attractive number.

### What an unknown looks like

An unknown is not a blank field, a guessed value, or `"N/A"`. It is a written
statement with four parts:

1. an identifier, such as `U3`;
2. what is unknown;
3. why it matters to the citizen; and
4. what the pack does in the meantime.

Example:

> `U3` - The online form may not ask for a permanent address. It matters because
> a citizen may need to keep the paper address block ready. The pack keeps
> `permanent_address` optional and tells the citizen to use it only if it is
> different. No official page read on 2026-11-30 settles the online field.

Keep the unknowns in the dossier and in the PR body. Do not invent a schema key
called `unknown`; the loader does not need it and the UI does not render it.

### What a conflict looks like

A conflict is a finding, not something to smooth over. For example:

- the service page says 14 days and the department FAQ says up to 21 days;
- one page lists no fee and another mentions a convenience fee.

Record both, name the governing value if there is one, and say why. If there is
no basis for choosing, say so. The dossier is the long-form record; the pack
must not pretend the conflict does not exist.

## 2. Where a pack lives

```text
catalog/candidates/<group>/<service>/
  service.json
  versions/<version>/service_pack.json
```

`<group>` mirrors the live catalog grouping, for example `edistrict`.
`<service>` is a short, stable folder name. The pack is a candidate until the
owner records the item 86 decision and a promotion PR moves it to
`catalog/services/...`.

The loader reads `catalog/services` only. A candidate cannot appear in
`list_services()`, cannot be opened by a draft, and cannot reach the demo. That
is a property of the code path, not a promise someone remembers. See
`catalog/candidates/README.md`.

Do not copy a candidate into `catalog/services` to "test" it. Point a test at
the candidate tree with a temporary `CATALOG_ROOT`, then restore it. Both
`list_services` and `get_pack` are `@cache`d, so clear both caches on either
side of the swap; §7.2 shows where.

## 3. `service.json`, field by field

| Field | Required | What it means | Rules |
|---|---|---|---|
| `slug` | yes | Stable service id used by the API and by stored drafts. | Lowercase kebab case; unique; do not change it after drafts exist. |
| `name` | yes | Citizen-facing service name. | Match the official name closely enough to be recognisable; do not add a promise. |
| `geography` | yes | Where the service applies. | For this lane, `Delhi`. |
| `department` | yes | The issuing department. | Use the official department name; do not shorten it so far that it becomes ambiguous. |
| `latest_version` | yes | The pack version the app should use. | Must equal `pack_version` in the pack and the folder under `versions/`. |
| `summary` | yes | One sentence explaining what the draft prepares. | Say "prepare"; do not say "apply", "submit", "approved", or "guaranteed". |
| `tags` | yes | Search/label words. | Non-empty strings; no claims. |
| `fee` | yes | What the official pages say about payment. | Quote the official wording or summarise it faithfully; if a convenience fee is unverified, say so. |
| `processing_time` | yes | What the official pages say about time. | Mark it indicative; if sources conflict, record both and say which is the planning figure. Never promise a date. |
| `sources` | yes | Pointers to the pages the pack relies on. | At least two; each has a non-empty `title` and an `https://` `url`; official sources, not aggregators. |

A source entry is only `title` and `url`. Do not add a `read_date` field here
unless the schema changes first; keep the read dates in the dossier. A link list
without a dossier is not a citation record.

## 4. `service_pack.json`, field by field

### 4.1 Identity

| Field | Required | Rules |
|---|---|---|
| `pack_version` | yes | Same as `latest_version` in `service.json` and the version folder. |
| `service_slug` | yes | Same as `slug` in `service.json`. |

### 4.2 `guidance`

| Key | Required | What it is | Rules |
|---|---|---|---|
| `what_it_is` | yes | Short explanation of the certificate. | Plain language; no eligibility guarantee. |
| `eligibility_notes` | no | Sourced eligibility facts and caveats. | Each note needs evidence; do not turn a guess into an eligibility rule. The current web catalog type does not render this key, so do not put a must-see safety warning only here. |
| `official_channel_steps` | yes | Ordered steps the citizen follows on the official channel. | Start from the official portal; never say RINAVI submits. |
| `not_a_submission_notice` | yes | The standard "review only" notice. | Do not weaken it. It must say RINAVI does not submit, declare, or guarantee an outcome. |

Keep guidance citizen-facing. Put analyst notes, code references, and test
commands in this guide or the PR, not in the pack.

### 4.3 `checklist_groups`

Each group is one evidence requirement.

| Key | Required | What it is | Rules |
|---|---|---|---|
| `id` | yes | Group id. | Unique, lowercase, stable; no spaces. |
| `label` | yes | What the citizen must attach. | Name the requirement, not a random document. |
| `requirement` | yes | Exactly `at_least_one` or `optional`. | `at_least_one` blocks draft completion until at least one document is linked; `optional` does not. |
| `accepted_classifications` | yes | A list drawn only from `income`, `identity`, `residence`. | An empty list is a wildcard: the group accepts any processed document. Use it only for optional reminders, not for a gated proof. |

At least one group should be `at_least_one`; an all-optional pack has no evidence
gate. `at_least_one` is a hard gate. A group with an empty classification list is
not a hard document-type check; it accepts anything. Put the accepted document
examples in the label or guidance, and cite the official list.

One official requirement should normally get one group. Do not split a single
requirement into several `at_least_one` groups just to make the list look
thorough; that makes a citizen attach more than the form asks for. Split only
when the form itself asks for separate evidence, such as one residence proof
for each of three years.

Some requirements are conditional or offer alternatives, and the pack has no
conditional group type. If the alternatives produce a document with a real
classification, use one `at_least_one` group. If an alternative is not a
classified document - for example, two attestations instead of a family
certificate - keep the group optional and put the condition and the alternate
path in guidance. Do not assign a false classification just to make the group
look enforceable. Record the condition in the dossier.

The backend also enforces classifications when a document is linked: a
document whose classification is not in the group's list is rejected with
`document_not_suitable`. The empty list accepts any processed document. That is
why an empty list belongs only on a reminder group.

### 4.4 `form_template.fields`

| Key | Required | What it is | Rules |
|---|---|---|---|
| `id` | yes | Field id. | Unique within the pack; stable; no spaces. |
| `label` | yes | The citizen-facing field label. | Use the printed form's wording when the pack carries that field. If a suffix is needed for usability, keep the printed words first. |
| `binding` | yes, may be `null` | A profile field key, or `null` when the field is pack-only. | Allowed bindings: `full_name`, `father_name`, `date_of_birth`, `gender`, `address`, `annual_income`, `aadhaar_number`. |
| `required` | yes | Boolean. | `true` blocks completion while empty. Do not mark a field required just because the form has a box; if mandatory status is not verified, leave it optional and record the unknown. |
| `format` | yes | One of `text`, `numeric`, `date`, `aadhaar`. | `text` accepts any non-empty string; `numeric` accepts digits only (no commas or decimals); `date` is `YYYY-MM-DD`; `aadhaar` is exactly 12 digits. |

A binding is a promise that the value comes from the profile and stays
source-linked. Use `null` for a value the citizen types only in this draft. Do
not bind a field to a profile key that does not match the meaning: a date of
birth is not `address`, and a document number is not `full_name`.

Inside a draft the citizen may deliberately use their own value instead of the
profile's for a bound field (the draft page's "Use my own value instead", sent as
`override_profile` on the field endpoint). That is an explicit, per-value choice,
not a change to the pack: the value is stored as entered by the citizen with an
`overrides_profile` mark, it is still format-checked, the export and the packet
say it was entered instead of the profile's, and the profile itself is untouched.
Pack authors do not need to do anything for it, and an unbound field has no
profile value to override.

Checks that depend on the service, such as a reminder an official page supports,
are not written in the pack. They are coded in
`backend/app/modules/applications/advisories.py` (non-blocking, with the source
named) or `validator.py` (a hard error), only when an official page states the rule
plainly. What was considered and left out for the Delhi Income Certificate is in
`docs/services/delhi-income-certificate-validation.md`; add a candidate there
rather than guessing.

When one printed field contains two facts, such as "Date and place of birth",
split it only at a clear boundary when the schema needs different formats. Keep
the printed label in the dossier mapping and record the split; do not drop one
of the facts.

Use `aadhaar` / `aadhaar_number` only when the official form actually needs the
number and the privacy review allows it. A pack should not collect an Aadhaar
number merely because the schema can store one. Prefer an identity-document
checklist group.

A field with `format: "aadhaar"` or `binding: "aadhaar_number"` is restricted:
the loader's snapshot drops it when a draft is created and every response drops
it again, so the citizen never sees it. `restricted_field` is only a guard for
a draft snapshotted before that filter existed. Do not add such a field
expecting the citizen to see it and leave it blank.

At least one field must be required. The pack is a preparation aid, not a
submission form; required means "the draft is not usable without it", not
"the government will reject it".

### 4.5 `form_template.declaration`

| Key | Required | What it is | Rules |
|---|---|---|---|
| `required` | yes | Whether confirmation is mandatory. | `true` for a real declaration. |
| `text` | yes | The exact declaration text, quoted from the official form or notification. | Do not paraphrase a legal declaration. Cite the source in the dossier. |

If the pack does not carry the declaration, the draft is not a usable
preparation aid. If the official form has no declaration, say so in the
dossier instead of inventing one.

If the official declaration is a fill-in template, keep its wording and mark
each blank with a square-bracket placeholder such as `[applicant name]`. Do not
invent a filled version. Record in the dossier which blanks are form fields,
and make sure the UI can display the placeholders. If it cannot, do not pretend
the sentence is exact; leave the declaration out and flag the gap.

## 5. Where classifications and bindings come from

The allowed classifications are defined in
`backend/app/modules/documents/extraction.py`:

```python
CLASSIFICATIONS = ("income", "identity", "residence")
```

The allowed bindings are the same module's `FIELD_KEYS`: `full_name`,
`father_name`, `date_of_birth`, `gender`, `address`, `annual_income`,
`aadhaar_number`.

Read those constants; do not copy them from an old pack. If a new
classification or binding is genuinely needed, that is a backend/schema
change, not a pack edit. Ask the owner and the backend owner first.

A classification is not a document name. `identity` can cover Aadhaar, voter
ID, passport, or another accepted identity document; the pack does not
enumerate every document in the classification. Put the official examples in
the group label or guidance.

## 6. Unknowns, conflicts, and `last_verified`

- `last_verified` is optional and additive; the loader supports it. Add it to
  a **published** pack only when the guidance was checked against the cited
  official source, and use the date of that check. Do not add it to a
  candidate: a candidate is not authoritative. The session log's pack-in-use
  column remains the operational record.
- Do not hide an unknown by leaving a required field blank. Either make the
  limitation visible in guidance and the PR, or leave the field optional.
- Do not average conflicting processing times or fees. Record both and state
  the governing value and why.
- Do not use a pack as evidence for another pack. A pack is a claim.
- Do not use an aggregator as the only source for a fact. Use it to find the
  official page, then cite the official page.

## 7. Tests for a candidate pack

Run from the repository root unless a command says otherwise.

### 7.1 Parse and load

```bash
cd backend
python -m pytest -q tests/contract/test_service_pack.py
```

That contract test covers the live income-certificate pack. The candidate
contract test at `tests/contract/test_candidate_packs.py` covers the current
domicile candidate and checks that the production root still hides it:

```bash
cd backend
python -m pytest -q tests/contract/test_candidate_packs.py
```

A candidate pack is gate-tested only when this test and the repository checks
in §7.3 pass. A green CI run without the candidate test proves only that the
rest of the repository still works.

### 7.2 What the candidate test must prove

At minimum:

1. a valid candidate pack loads through `_pack`;
2. a deliberately broken classification or requirement raises `CatalogError`;
3. the candidate metadata has at least two `https://` sources, and each source
   has a title;
4. every field id is unique; each `binding` is either `None` or in `FIELD_KEYS`;
   each `format` is one of `text`, `numeric`, `date` or `aadhaar`; `required` is
   a boolean; and at least one field is required;
5. every group id is unique; each `requirement` is `at_least_one` or `optional`;
   each `accepted_classifications` entry is a known classification; and at least
   one group is `at_least_one`;
6. the declaration is required and has text; guidance has `what_it_is`, a
   non-empty `official_channel_steps`, and `not_a_submission_notice`;
7. with the normal production root, `list_services()` equals the slug set under
   `catalog/services` and the candidate slug is absent;
8. after patching `loader.CATALOG_ROOT` at the candidate tree, both `@cache`d
   lookups are cleared with `loader.list_services.cache_clear()` and
   `loader.get_pack.cache_clear()`; without the clears the test reads the
   production catalogue and fails for the wrong reason. The candidate is then
   discoverable and its latest pack loads; and
9. `node scripts/check_demo_sync.mjs` stays green.

Do not "test" by changing production `catalog/services`. Restore
`CATALOG_ROOT` and clear both caches again in a `finally` block, so a later test
in the same process does not see the candidate tree.

### 7.3 Run the repository checks

```bash
node scripts/check_demo_sync.mjs
bash scripts/check.sh
```

On Windows the second command is `scripts/check.ps1`. A docs-only pack PR may
not need the whole suite, but the demo drift check is always required.

## 8. Promotion

A candidate becomes a service only when both happen:

1. the owner records the item 86 decision in
   `docs/planning/v1-checklist.md` on the WP1/WP8 evidence; and
2. the promotion PR moves the folder into `catalog/services/...` and updates
   `docs/assets/js/pack.js` in the same change.

A green test publishes nothing. Merging a candidate publishes nothing. The
owner's recorded decision is the gate; the promotion PR is the mechanism.

Before promotion, the candidate is public on GitHub but not served by the app.
Treat every pushed candidate as something a stranger may read. Do not put real
citizen data in it.

## 9. Review checklist

Before opening the PR:

- [ ] The dossier has a URL and read date for every fact the pack uses.
- [ ] Unknowns have IDs and are visible in the dossier/PR; no guessed facts.
- [ ] Conflicts are recorded, with the governing value and why.
- [ ] `service.json` has at least two official `https://` sources and all
      required fields.
- [ ] `latest_version` matches the folder and `pack_version`.
- [ ] Field IDs and group IDs are unique; labels are citizen-facing.
- [ ] Every binding is in `FIELD_KEYS` or `null`; every format is one of the
      four allowed values.
- [ ] At least one field is required, and required flags are justified.
- [ ] Every classification is one of `income`, `identity`, `residence`; no
      typo and no invented classification.
- [ ] At least one group is `at_least_one`; every gated group has a real
      evidence requirement; empty classification lists appear only on optional
      reminders.
- [ ] The declaration is exact and marked required.
- [ ] No `aadhaar_number`/`aadhaar` field unless the official form and privacy
      review require it.
- [ ] No `last_verified` on a candidate pack; no real citizen data, no
      portal credentials.
- [ ] No change to `catalog/services/**`, `docs/assets/js/pack.js`, or
      `docs/compliance/**`.
- [ ] The tests above were run, and the PR body says what was not run.

## 10. How we know this guide is finished

The test is not a spelling check. Give this guide and the official source
pages to Ayush or the owner and ask them to produce a dossier and a candidate
pack for a third service **from the guide alone**. They must
not need to ask us a question.

If they ask a question, the guide is missing an answer. Add the answer to the
guide, not just to the PR thread. When they can finish the third service
without help, the guide is done.

Record the dry-run result in the guide's PR body. Do not publish the third
service as part of that test; it stays a candidate until item 86.

## 11. One-page order of work

1. Write the dossier: sources, read dates, unknowns, conflicts, explicit
   eligibility verdict.
2. Build `service.json` from the dossier.
3. Build `service_pack.json`: guidance, groups, fields, declaration.
4. Run the loader/contract checks and the demo drift check.
5. Open one candidate PR with the dossier link, what changed, how tested, and
   what is not covered.
6. Stop. Review and promotion are separate owner decisions.

The pack is a proposal. It is allowed to say "not verified". It is not allowed
to guess.