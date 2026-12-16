# Delhi Income Certificate: draft validation rules and what was left out

Status: written 2026-12-16 for pack `delhi-income-certificate` 1.0.0. Phase A, local
only, Assist-only. RINAVI prepares a draft for the citizen to review. It does not
submit, and nothing here decides whether anyone is eligible for anything.

This page is the evidence behind the deterministic checks on a draft of this
service: which ones exist, which official page supports each, and which candidate
checks were **not** built and why. Read it before adding a rule. The rule for this
page is simple: a check is coded only when an official Delhi Government page states
the thing plainly (or the thing is a plain fact, such as a calendar). Where the
official pages are silent, say different things, or describe a different
certificate, the candidate stays here and is not coded.

## 1. Three kinds of result

| Kind | What it does | Where it lives | Examples |
|---|---|---|---|
| **Hard error** (validation issue) | Listed under "To do before you can finish". Blocks Preview, Finish, export and the packet. The citizen fixes the value or chooses to keep their own value where that is allowed. | `backend/app/modules/applications/validator.py`, returned as `validation` | `field_required`, `field_format_invalid`, `date_in_future` |
| **Advisory** | Listed under "Worth a second look" and next to the field, with the official page it comes from. Never blocks anything, is not stored, is not in the export or the packet. | `backend/app/modules/applications/advisories.py`, returned as `advisories` | `name_differs_from_profile` |
| **Candidate, not built** | Recorded in section 5 with the reason. | this page | the rest |

A hard error is for data that cannot be right (an impossible date) or that the
pack's own rules already require. An advisory is for a reminder an official page
supports but that the citizen may legitimately have a reason to ignore. Neither is
an eligibility decision.

## 2. Sources reviewed

Fetched on 2026-12-16 with the session's web-fetch tool. Where the tool says it
returned a stored copy, the retrieval date is the tool's, not necessarily today.
Pages marked "not read" could not be opened (robots.txt unreachable), so nothing
here relies on their content except as already recorded in
`docs/compliance/portal-permission-register.md`.

| ID | Source | What it says that matters here | Limits |
|---|---|---|---|
| S1 | [Revenue Department, GNCTD: Income Certificate](https://revenue.delhi.gov.in/revenue/income-certificate) (listed in the service's `sources`) | Documents: application form; Aadhaar not compulsory, otherwise any one of PAN, passport, driving licence, voter card; self-declaration in the prescribed format; photograph captured by webcam; proof of present residence; "a salary slip or other documents showing the applicant's family income"; supporting documents for monthly expenditure. "All documents needs to be attested by Gazetted Officer." "The name of the applicant on the AADHAR card should match with Name of the Applicant." No fee. Issued in 14 days. | States no eligibility criteria, income limit, age rule, financial year or validity. |
| S2 | Revenue Department income certificate application form (PDF linked from the forms page, `input_9055.pdf`) | Asks for beneficiary details (e-District or Aadhaar number, name, parents' and spouse's names, gender, date of birth, contact details, present and permanent addresses), purpose (checklist plus "Others"), period of stay in Delhi, economic status including **monthly income**, a family income and assets table, expenditure and loans. Declaration that the information is true and correct. | Retrieved copy dated 2026-11-29. The page itself notes a header mismatch ("Surviving Member Certificate") on the form. Asks for monthly figures only; names no income period or financial year; states no validity. |
| S3 | [District Magistrate (North West), Income Certificate](https://dmnorthwest.delhi.gov.in/service/income-certificate/) | Entitled: a citizen of India who is a permanent resident of the territorial jurisdiction of NCT of Delhi. Documents: one identity proof; one present-address proof; **one permanent-address proof**; "salary slips where applicable"; expenditure documents; signed self-declaration. Self-attested copies of originals at the CSC or uploaded online; some documents may need physical verification. Photograph specification. | A district page, not the department's page. Does not state income limits, age rules, dates, validity or the form fields. The guideline and performa PDFs it links were not retrievable. |
| S4 | [Revenue Department, Income Certificate (older information page)](https://revenue.delhi.gov.in/revenue/income-certificate-0) | Application at the SDM office; plain-paper application, ration card copy, affidavit; local enquiry by bailiff or other staff; response "normally within 21 days". | States no eligibility, validity or form rules. Its 21-day figure differs from S1's 14 days. |
| S5 | [Revenue Department office memorandum on Income and Assets certificates for the EWS category](https://revenue.delhi.gov.in/sites/default/files/revenue/important-news/issuance_of_income_asset_certificate-compressed_1.pdf) | EWS certificate only: family gross annual income below Rs 8 lakh, listed asset exclusions, income for the financial year before the application year, valid for the financial year of issue. | **A different certificate** (reservation in central government recruitment). Its rules are not the general income certificate's and are not used. |
| S6 | e-District Delhi general FAQ | Per the permission register (checked 2026-12-04): Q9 mentions self-attested copies of supporting documents at the counter; Q2 says "The file size should not be more than 100 KB". | Not read in this review (robots.txt unreachable). General to the portal, not the income certificate; the register records that the upload screen has not been observed. |
| S7 | e-District Delhi home page | General description of the portal only. | No service-specific content. |
| not read | DM Shahdara "Guidelines on Issuance of Income Certificate"; DM South West income certificate page; Delhi government `doit_revenue` page; e-District general FAQ PDF | Could not be opened (robots.txt unreachable). | Nothing is assumed from them. |

Third-party "how to apply" sites turned up in searching and were not used.

## 3. Audit of the existing validation

What `validate_draft` already checks for this pack, and what that rests on.

| Check | Basis | Finding |
|---|---|---|
| Required fields present (name, father's/husband's name, date of birth, address, annual income, purpose) | The pack's own form template | Reasonable: these are on the official form (S2) in some shape. The pack and the form are not identical; see C1. |
| `text`, `numeric`, `date`, `aadhaar` formats; real calendar date; ASCII digits only | Format vocabulary of the pack schema | Sound. The portal's own input rules are not published in the sources read, so these are RINAVI's formats, not the portal's. |
| Bound values stay linked to the confirmed profile (`value_not_source_linked`, `value_diverges_from_profile`) | `authoring-a-pack.md`; the citizen may now deliberately keep their own value | Sound. |
| Declaration confirmed | S1, S3: a self-declaration is required | Supported. |
| Each required checklist group has a document (`at_least_one`): identity, residence, income evidence | Pack | Identity and residence are supported by S1 and S3. **Income evidence is not clearly mandatory:** S1 lists "a salary slip or other documents showing the applicant's family income", while S3 says "salary slips where applicable". This is an existing blocking rule on an unclear basis. Not changed here; see C2. |
| Attached documents still exist and are processed | Local data integrity | Sound. |
| Accepted document types per group | Pack | The residence group also accepts identity documents. S3 lists Aadhaar, passport and others as address proof, so this is consistent. |
| **Gap found:** a text field accepts a value containing a line break | `text` pattern is `.+` with DOTALL | The export writes `- {label}: {value} ({source})`, so a value that contains a line break can add what looks like another line to the exported text (for example a fake "Declaration" line). The web form cannot type a line break, the API accepts one. Not built: it is a data-hygiene and export-integrity question for the owner, not a Delhi Government rule. See C14. |

## 4. Rules built

### R1. Date of birth in the future: hard error `date_in_future`

- **Rule.** A field bound to the profile key `date_of_birth` whose value is a real
  date later than today (plus one day of slack) is a hard error. The message says the
  date is in the future and to enter the date of birth on the citizen's documents.
- **Basis.** A fact about calendars, not a government rule. No source is needed and
  none is claimed. It applies to every pack through the profile key.
- **Why one day of slack.** The server clock is UTC and India is ahead of it, so a
  date that is "today" for the citizen can be "tomorrow" for the server. A birth
  today or tomorrow is never refused; two days ahead is.
- **What it does not do.** It does not judge age. A very young or very old applicant
  is not flagged (see C3).
- **Citizen's way out.** Correct the value. A value filled from the profile can be
  changed on the Profile page, or the citizen can use their own value instead.
- **Tests.** `tests/unit/test_application_validator.py` (future, boundary days,
  bound to date of birth only, profile-origin value), browser journey in
  `apps/web/e2e/draft-review.spec.ts`.

### A1. Kept name differs from the profile name: advisory `name_differs_from_profile`

- **Rule.** Only when the citizen deliberately kept their own value for the
  applicant name (the override choice), and a confirmed profile name exists, and the
  two differ after ignoring spacing and letter case: show a "worth checking" note.
- **Basis.** S1: "The name of the applicant on the AADHAR card should match with Name
  of the Applicant." The profile name comes from the citizen's own identity
  documents, so a different name is worth checking against the ID they will submit.
- **Why only an advisory.** The sentence names the Aadhaar card, and RINAVI's
  profile name may come from another identity document. The citizen may have a
  legitimate reason for the difference (a spelling correction, a recent change). The
  note says which name is on the profile, quotes the official page, and says "You
  can still keep it".
- **What it does not do.** It does not say which name is correct, does not block,
  is not stored, and is not in the export or the packet. With no confirmed profile
  name there is nothing to compare, so nothing is said.
- **Traceability.** Each advisory carries its source title, URL and the date the
  source was checked. A contract test requires every rule's source URL to be one of
  the service's listed `sources`.
- **Tests.** `tests/unit/test_application_advisories.py`, an API test that the
  advisory appears and still lets the draft be exported and completed,
  `DraftDetail.test.tsx`, and the browser journey (with an axe scan).

## 5. Candidates not built

| # | Candidate | Why it is not a rule |
|---|---|---|
| C1 | **Annual income vs monthly income.** The pack asks for "Annual income (INR)"; the official form (S2) asks for **monthly** income and a family table. | A mismatch between the pack and the form, not something a validator can settle. There is no second figure to compare, and changing the pack's field changes its design (a pack-version question). **Owner decision.** |
| C2 | **Make income evidence non-blocking.** S1 and S3 disagree on whether a salary slip or other income document is required ("where applicable"). | It is an existing rule on an unclear basis; relaxing it changes the pack's checklist and the portal register's assumptions. Reported, not changed. **Owner decision.** |
| C3 | **Age limits or "minor" warnings.** | No source read states an age rule for the general income certificate. Not invented. |
| C4 | **Income limits, ceilings, "below Rs 8 lakh".** | S5 is the EWS certificate, a different service. No limit is stated for the general certificate. A limit would also be an eligibility decision. |
| C5 | **Financial year or validity checks** (income for the previous financial year; "valid for the financial year of issue"). | Same: only S5 states these, for EWS. S1 and S2 state neither. |
| C6 | **Address must be in Delhi** (look for "Delhi" or a PIN). | Residence in NCT of Delhi is an eligibility condition (S3). Text matching would declare people eligible or ineligible and would be wrong for many real addresses. Not done; the pack's existing note says to apply only if the official service accepts your residence. |
| C7 | **Permanent-address proof as a second residence group.** | S3 lists a mandatory permanent-address proof; S1 lists only present residence. Conflicting, so no new blocking group. |
| C8 | **Attachment attestation** (gazetted vs self-attested). | S1 and the e-District FAQ disagree; the register already records the pack tells the citizen to confirm on the portal. |
| C9 | **100 KB upload size advisory.** | Stated in a general FAQ (S6), not read here, not confirmed for this service, upload screen never observed. The register keeps it as "not presented as the current rule". |
| C10 | **Gender allowed values.** | The form field exists (S2) but the sources read give no list of values. |
| C11 | **Name character set or length; father's name differs from applicant name; income of zero; very large income; very old date of birth.** | No source states any of these. A "plausibility" limit would be RINAVI's guess. |
| C12 | **Aadhaar-name match for the profile-origin name.** | The profile name is already linked to the citizen's confirmed document value; there is nothing to compare. Covered for the override case by A1. |
| C13 | **Photograph rules** (webcam capture, size, background). | The photo is taken or uploaded at the portal; RINAVI's group is optional and has no image checks. S3's specification is a district page. |
| C14 | **Reject line breaks and control characters in text fields.** | Real gap (section 3), not a Delhi rule. It affects the export and may touch how input is treated across all packs, so it is left to the owner. |

## 6. Adding a rule later

1. Find the official page. Quote the sentence. If the sources disagree or are silent,
   add the candidate to section 5 and stop.
2. Decide hard error or advisory. If a reasonable citizen could have a legitimate
   reason to differ, it is an advisory.
3. A hard error goes in `validator.py`. An advisory goes in `advisories.py` with its
   source; the source URL must be one of the service's listed `sources`.
4. Write the message so it says what is wrong, what to do next, and (for an
   advisory) that the citizen may keep their value.
5. Add unit tests, an API test, a page test and, for anything the citizen sees, a
   browser journey with an axe scan.
6. Update this page.

## 7. Not changed

Consent, retention, security controls, the audit allow-list, the legal-review scope,
the service pack itself, the service scope and the other service pack. No external
service or model is involved: every check is a plain function of the draft, the
confirmed profile values and today's date.
