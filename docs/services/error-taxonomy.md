# Error taxonomy and recovery playbook

Status: draft for owner review. Scope: the error-taxonomy deliverable for item 88.
Baseline: `main` at `be19232`, read on 2026-12-01.

**Update, 2026-12-27 (G8 follow-up synchronisation).** The vault upload rows below (sections 4, 5, 6.2, 6.5, 7, 8.4, 8.7, 10.2, 11, 12 and 13) now describe the upload validation and recovery behaviour of PR #288, read at its head `f35e326`: an empty file is refused as its own case, and a failed upload is no longer reported as a flat "Upload failed.". That PR is not on `main` until it is merged, so until then these rows describe `f35e326`, not `be19232`. Merge this documentation change with or after #288, not before it. Every other row keeps the 2026-12-01 baseline and was not re-read. This update changes documentation only. It does not decide the open G8 owner and legal questions (the deletion of documents after a withdrawal, the second failed deletion message, the runbook's deletion wording, and the support-boundary wording in the briefing), and it does not change consent, retention, encryption or authentication policy.

This document is the citizen-support contract for every deliberate error the RINAVI API can return, the framework responses the web app can receive, and every error surface the web app currently has. It is documentation only: it does not change error handling, copy, or behaviour.

## 1. What this covers, and what it does not

In scope:

- every deliberate `HTTPException` and custom error code in `backend/app`;
- framework responses the web app can receive: request validation, unknown route, wrong method, rate limit, body limit, and unhandled server error;
- the browser's handling of a missing response, a timeout, or a non-JSON error;
- the recovery path, the support tier, and the citizen-facing sentence for each.

Not in scope:

- CPGRAMS grievance preparation, legal notices, or the grievance officer's process; item 88 is broader than this playbook.
- changing backend or web code. The gaps found here are recorded in section 11, not fixed in this PR.
- participant data, live incident response, monitoring, or alerting.
- promises about a government portal's behaviour. RINAVI never submits, and a portal failure is outside this taxonomy.

## 2. How to use this document

1. Find the row by HTTP status and by what the citizen was doing.
2. Use the **citizen sentence** exactly, or a translation that keeps the same meaning.
3. Give the **recovery** step. Do not stop at "try again".
4. If the row says support, follow section 9. Collect the route, time, status, and the action that failed; never collect Aadhaar, OTPs, passwords, or document contents.
5. Do not show the API `detail`, an error ID, a stack trace, or an internal class name to the citizen.

The **ID** column is a documentation handle for support and tests. The API does not return these IDs today; use the status plus the trigger, not the ID, when reading a live response.

## 3. Rules that apply to every error

1. **One sentence, one next step.** The citizen should know whether to sign in, grant permission, fix an input, wait, retry, or contact support.
2. **Never blame the citizen for a server fault.** A 500 or 503 is ours, not theirs.
3. **Never promise that data is safe unless the code guarantees it.** Say what is true: the draft is still there, the account was not deleted, or the record was kept.
4. **Never ask for a secret in support.** No Aadhaar number, OTP, password, passkey, or full document. The account email and the time of the error are enough to start.
5. **Retry once, not in a loop.** A repeated 429 gets worse; a repeated upload can create a duplicate document.
6. **401 is identity. 403 is permission.** Signing in again does not fix a missing consent, and granting consent does not fix an expired session.
7. **Do not turn a 404 into "your data is gone".** A 404 can mean a stale link, a deleted item, a different account, or a service that is no longer live.
8. **A validation issue is not an API error.** Draft validation codes are listed in section 10 so support can help a blocked draft without inventing a new error.
9. **Keep the official channel separate.** If the portal is down, RINAVI's packet is unchanged; the citizen must use the official channel. RINAVI does not submit on their behalf.
10. **When in doubt, escalate rather than improvise.** A wrong promise about deletion or submission is worse than a short delay.

## 4. Error envelope

Most errors use FastAPI's JSON shape:

```json
{"detail": "A human-readable reason"}
```

Request-validation errors use an array:

```json
{"detail": [{"type": "missing", "loc": ["body", "service_slug"], "msg": "Field required"}]}
```

Exceptions:

- A production **500** is normally plain text `Internal Server Error`, not JSON, because no generic JSON handler is registered. The web wrapper falls back to `API request failed: 500`.
- A **413** from the body-limit middleware and a **429** from the limiter are JSON with `detail`.
- A deliberate `HTTPException` with no `detail` can return an empty/default detail. Treat an empty detail as "not found", not as a code.
- An upload of a zero-byte file returns **422** with a plain-string `detail` of exactly `File is empty`, not the validation array above. The same string is a constant in `backend/app/modules/vault/validation.py` and in `apps/web/src/lib/vault.ts`, and a backend test fails if the two differ. The browser uses it to tell an empty file from any other 422.

The web wrapper `apps/web/src/lib/api.ts` uses `detail` when it is a non-empty string or a validation array; otherwise it shows `API request failed: <status>`. It does not wrap a network failure or a timeout: the browser's own `TypeError` (no connection) or `AbortError` (timeout) reaches the caller unchanged. Ordinary requests give up after 30 s and an upload after 120 s. The vault upload handler tells these cases apart and answers them in plain language (section 7); no other page does yet.

## 5. Status map

| Status | Meaning in RINAVI | First move |
|---|---|---|
| 400 | The request was understood but could not be processed, or a passkey ceremony failed. | Restart the passkey step; if it repeats, support. |
| 401 | No valid session, or an unknown passkey credential. On an upload: the sign-in ended, and the upload was not accepted. | Sign in again or use another passkey; then upload again. |
| 403 | The session is valid but the purpose consent is missing. On an upload the page returns to the consent gate. | Grant the named permission, then retry. |
| 404 | The item, service, route, or field is not there. | Refresh; check the account and the link. |
| 409 | A state conflict: unresolved draft, race, duplicate passkey, or a profile transition. | Resolve the state, then retry once. |
| 413 | The request body or uploaded file is over the limit. | Use a smaller JSON body or a file under 10 MB. |
| 415 | The uploaded file type is not supported. | Use PDF, PNG, JPEG, or TXT. |
| 422 | Request validation failed, or the draft link is not allowed. On an upload, `File is empty` means a zero-byte file. | Fix the input or choose a suitable document. For an empty upload, choose a file that is not empty. |
| 429 | A rate limit was hit. | Wait, then retry once; do not create another account. |
| 500 | An unhandled server fault. For an upload, the outcome is unknown: the file may or may not have been saved. | Check the saved state first (for an upload, the document list); retry once only if it is not there; then support. |
| 503 | A storage erase failed, so RINAVI kept the record. | Retry; then support. Do not assume deletion. |

For an upload, 401, 403, 413, 415, 422 and 429 are refusals made before the file is stored, so the file was not accepted. A 5xx, a lost connection and a timeout are different: the browser did not get a clear answer, so RINAVI cannot say whether the file was saved (sections 6.2 and 8.7).

## 6. Error catalogue

### 6.1 Identity, session, and consent

| ID | HTTP | Trigger and current `detail` | Citizen sentence | Recovery | Self-service |
|---|---|---|---|---|---|
| `AUTH-01` | 401 | A protected route has no session cookie; `Not authenticated`. | "You are signed out. Sign in to continue." | Sign in, then return to the page. Signing out does not delete drafts or documents. | Yes |
| `AUTH-02` | 401 | The cookie exists but the session is expired, revoked, or unknown; `Invalid session`. | "Your session has ended. Sign in again." | Sign in again. Do not keep retrying the old tab; it still has the old cookie. | Yes |
| `CONSENT-01` | 403 | A route guarded by a purpose has no active grant; `Active consent required for <purpose>`. | See the purpose table below. | Grant the named permission on the page that asks for it, then repeat the action. | Yes |
| `CONSENT-02` | 404 | Withdrawing a grant that is not the caller's or does not exist; `Consent record not found`. | "That permission record was not found." | Refresh permissions. It may already be withdrawn or belong to another account. | Yes |
| `CONSENT-03` | 422 | A grant request names a purpose outside the four values; validation array includes `Unknown consent purpose. Accepted values: ...`. | "That permission type is not recognised." | Refresh the page and use the listed permission buttons. If it repeats, support. | Yes |
| `AUTH-03` | 401 | Passkey login found no stored credential; `Unknown credential`. | "This passkey is not recognised. Try another passkey." | Use another registered passkey. If none works, contact support; account recovery is not self-service. | No, if no other passkey |
| `AUTH-04` | 401 | The stored credential points to a user that no longer exists; `User no longer exists`. | "This account is no longer available." | Contact support. Do not create a duplicate account with the same email before support checks. | No |
| `PASSKEY-01` | 400 | The challenge is missing or older than five minutes; `Unknown or expired challenge`. | "The passkey request expired. Start again." | Return to sign-in or registration and start a new passkey attempt. | Yes |
| `PASSKEY-02` | 400 | Registration verification failed; the `detail` is the verifier's raw message and varies. | "The passkey could not be verified. Try again." | Retry once. If it repeats, try another passkey or device, then support. | Yes, then support |
| `PASSKEY-03` | 400 | Login verification failed; the `detail` is the verifier's raw message and varies. | "The passkey could not be verified. Try again." | Retry once. If it repeats, try another passkey, then support. | Yes, then support |
| `PASSKEY-04` | 400 | The login credential JSON cannot be parsed; `Invalid credential`. | "The passkey response was not valid. Try again." | Restart the passkey sign-in from the beginning. | Yes |
| `PASSKEY-05` | 409 | The same authenticator is already registered; `This passkey is already registered`. | "This passkey is already registered." | Sign in with it, or register a different passkey. | Yes |
| `DEV-01` | 404 | Dev sign-in is disabled; default 404 body with no RINAVI message. | "This sign-in method is not available." | Use passkey sign-in. This route exists only outside production and is not a citizen recovery path. | Yes |
| `ACCOUNT-01` | 503 | Account deletion could not purge stored files; `Account data could not be erased; try again`. | "Your account is still here, but we could not finish erasing its files." | Retry deletion. If it repeats, contact support and do not assume the account is gone. | Retry, then support |

### Consent purposes

| Purpose | What it allows | Where the citizen grants it |
|---|---|---|
| `documents.processing` | Upload, list, read, download, and retry vault documents. Deletion stays available after withdrawal. | `/vault` |
| `profile.storage` | List, promote, save, confirm, and correct profile values. Promotion also needs `documents.processing` because it reads document fields. Rejecting a value stays available after withdrawal. | `/profile` |
| `applications.preparation` | Create, read, and edit drafts; export; also apply again from a case. Completion needs both this purpose and `locker.tracking`, because it writes a case. Deletion stays available after withdrawal. | `/applications`, `/catalog` |
| `locker.tracking` | List, read, and update application cases. | `/locker` |

Withdrawing a permission stops the guarded action. It does not, by itself, erase data. Deletion is a separate action; say so rather than implying that withdrawal is deletion.

### 6.2 Profile, catalogue, and vault

| ID | HTTP | Trigger and current `detail` | Citizen sentence | Recovery | Self-service |
|---|---|---|---|---|---|
| `PROFILE-01` | 404 | Promoting a document that is not the caller's or does not exist; default 404 body. | "That document was not found." | Refresh the vault. Choose a document that is Ready. | Yes |
| `PROFILE-02` | 404 | Confirming, correcting, or rejecting a value that is not the caller's or does not exist; default 404 body. | "That profile value was not found." | Refresh the profile page; another tab may have removed it. | Yes |
| `PROFILE-03` | 409 | The document is not processed, or a promote race lost twice; `Document has no extracted fields to promote` or `Profile changed while promoting; try again`. | "This document has no extracted values to add yet." or "Your profile changed while we were adding values. Try again." | Wait for Ready, then retry. If the document needs attention, fix or replace it first. | Yes |
| `PROFILE-04` | 409 | Confirming a value that is no longer unconfirmed; `Only unconfirmed values can be confirmed`. | "This value is already confirmed or no longer waiting." | Refresh the profile and use the current state. | Yes |
| `PROFILE-05` | 409 | Rejecting a confirmed value; `Confirmed values cannot be rejected`. | "Confirmed values cannot be removed." | Correct it or leave it. Removing the source document marks linked values stale; it does not delete a confirmed value. | Yes |
| `CATALOG-01` | 404 | A service is not in the live catalogue; `Service not found` on catalogue detail, draft creation, or apply-again. | "This service is not available." | Refresh the catalogue and choose a listed service. An existing draft can still open from its snapshot, but do not start a new one until the service is back. | Yes |
| `VAULT-01` | 404 | The document is missing, not owned by the caller, or its stored copy is unavailable; default 404 body. | "That document was not found." | Refresh the vault. If the record exists but the file does not, upload it again. | Yes |
| `VAULT-02` | 413 | The uploaded file is over 10 MB; `File exceeds the 10 MB limit`. | "That file is larger than 10 MB." | Choose a smaller file, compress it, or split the PDF. This is a definitive refusal: it is made before anything is stored, so RINAVI has not saved the rejected upload. | Yes |
| `VAULT-03` | 415 | The content is not PDF, PNG, JPEG, or TXT; `Supported types: PDF, PNG, JPEG, TXT`. | "That file type is not supported. Use PDF, PNG, JPEG, or TXT." The web app shows "Supported types: PDF, PNG, JPEG, TXT." | Convert or choose a supported file. Images are accepted but OCR is not configured yet; a text PDF or TXT is more reliable. A zero-byte file is not this case; see `VAULT-05`. | Yes |
| `VAULT-05` | 422 | A zero-byte upload; `File is empty`. The check runs after the size check and before the type check, so an empty file is never reported as an unsupported type. | "That file is empty, so there is nothing to read. Choose a document that is not empty: a PDF, PNG, JPEG or TXT file." | Choose a file that has content. This is a definitive refusal: nothing was stored. A file that has bytes but no readable text (a whitespace-only TXT, a scanned PDF) is not refused here; it is accepted and lands in Needs attention with `no_text_layer` (section 10.2). | Yes |
| `VAULT-06` | none (browser-side), or 5xx | The browser cannot confirm what happened to an upload: there was no connection (the browser's `TypeError`), no reply within 120 s (`AbortError` or `TimeoutError`), or the server answered 5xx. The file may have been stored before the reply was lost or before the server failed. Not an API row: the first two never reach the server's answer, and the third has no useful `detail` (a production 500 is plain text). | One of three sentences, each followed by "The file may or may not have been saved. Check your document list before trying again, so the same document is not added twice.": "RINAVI could not reach the server, so it could not complete or confirm this upload." (no connection), "RINAVI did not get a reply in time, so it could not complete or confirm this upload." (timeout), "RINAVI ran into a problem and could not complete or confirm this upload." (5xx). | Open the document list before doing anything else. If the file is there, do not upload it again. If it is not, upload once more. Never tell the citizen the file was not saved. The page re-reads the list by itself after such a failure; if that read also fails, the list stays as it was and the citizen must reload. | Yes, then support if it repeats |

Two more upload refusals are definitive because they are made before storage, and reuse existing rows instead of new IDs: a 401 (`AUTH-02`) shows "RINAVI did not accept the upload because your sign-in has ended. Sign in again, then upload the file."; a 429 (`HTTP-429`) shows "RINAVI did not accept the upload because there were too many in a short time. Wait a while, then try again." Any other 4xx on an upload (for example `HTTP-400`) shows "RINAVI did not accept this upload. Check the file, then try again." A 403 shows no message: the page returns to the consent gate (`CONSENT-01`). The web app never shows the API `detail`, an exception message or a response body for an upload.
| `VAULT-04` | 503 | Deleting the stored copy failed; `Document could not be erased; try again`. | "The document was not deleted. We could not erase the stored copy." | Retry the deletion. The record is kept so it can be retried; do not upload a duplicate unless support says so. | Retry, then support |

### 6.3 Drafts

| ID | HTTP | Trigger and current `detail` | Citizen sentence | Recovery | Self-service |
|---|---|---|---|---|---|
| `DRAFT-01` | 404 | The draft is missing, deleted, or owned by another account; `Draft not found`. | "That draft was not found." | Refresh applications. Open the draft from the list; if it is gone, start a new one. | Yes |
| `DRAFT-02` | 404 | The field id is not in the draft's pack snapshot; `unknown_field`. | "This draft no longer has that field." | Refresh the draft. Do not keep editing a stale tab. | Yes |
| `DRAFT-03` | 422 | A legacy draft snapshot still carries a restricted field; new drafts drop those fields at creation and on every response, so a draft made today cannot trigger this; `restricted_field`. | "This value is entered only on the official portal, not in RINAVI." | Leave it blank and enter it on the official form. There is no RINAVI retry for this field. | No, by design |
| `DRAFT-04` | 422 | The checklist group id is not in the snapshot; `unknown_group`. | "This evidence group is no longer part of the draft." | Refresh the draft, then attach the document to a current group. | Yes |
| `DRAFT-05` | 422 | The document is missing or not processed; `document_not_available`. | "That document is not ready yet." | Wait for Ready, retry processing, or upload a new copy. Then attach again. | Yes |
| `DRAFT-06` | 422 | The document classification is outside the group's accepted list; `document_not_suitable`. | "That document does not match this evidence group." | Choose a document of the accepted type, or use another group. Do not rename a file to bypass this. | Yes |
| `DRAFT-07` | 409 | Export is blocked by validation issues; `Draft has unresolved issues`. | "Resolve the highlighted issues first." | Fix the validation list in section 10.1, then export again. | Yes |
| `DRAFT-08` | 409 | Complete is blocked by validation issues; `Draft has unresolved issues`. | "Resolve the highlighted issues first." | Fix the validation list, then complete again. | Yes |
| `DRAFT-09` | 409 | Two completes raced and the loser could not find the winner's case; `Case could not be created; try again`. | "We could not finish creating the case. Try again." | Check the locker first. If the case is not there, retry Complete once. Do not create a new draft. | Retry, then support |

`DRAFT-10` is `CATALOG-01` on draft creation: the service is no longer live. The same recovery applies.

### 6.4 Locker

| ID | HTTP | Trigger and current `detail` | Citizen sentence | Recovery | Self-service |
|---|---|---|---|---|---|
| `LOCKER-01` | 404 | The case is missing or owned by another account; `Case not found`. | "That application case was not found." | Refresh the locker. Open the case from the list; if it is gone, support may need to check. | Yes, then support |
| `LOCKER-02` | 422 | The service-level event guard rejected an event type; `unknown_event_type`. The request schema accepts only the citizen update types, so the UI should not reach this; it is a client bug if it does. | "That update type is not allowed." | Refresh the case and use a visible update action. If it repeats, update the app or support. `created` is written internally and cannot be recorded by a citizen. | No, client bug |

`LOCKER-03` is `CATALOG-01` on apply-again: the service is no longer live, so a new draft cannot be assembled. The existing case remains readable.

### 6.5 Request, rate limit, and server

| ID | HTTP | Trigger and current `detail` | Citizen sentence | Recovery | Self-service |
|---|---|---|---|---|---|
| `HTTP-400` | 400 | A malformed multipart body or an upload the framework cannot parse; framework message. | "That upload could not be read. Try choosing the file again." (Support wording. The vault page shows its general refusal for any other 4xx: "RINAVI did not accept this upload. Check the file, then try again.") | Retry from the page. If it repeats, convert the file or use another browser, then support. | Yes, then support |
| `HTTP-413` | 413 | The JSON body is over the 1 MiB JSON limit; `Request body too large`. | "That request was too large." | This is an API/client problem, not a file-upload problem. Use the normal page; if it repeats, support. | No, usually a bug |
| `HTTP-422` | 422 | FastAPI request validation failed: missing field, wrong type, invalid UUID, a value longer than its field limit, invalid date, invalid event type, or invalid consent purpose. An empty upload is a 422 too, but with the plain-string detail `File is empty`; see `VAULT-05`. | "Some details are missing or not in the expected format." | Use the page controls and fix the highlighted input. Do not send a hand-built request. | Yes |
| `HTTP-429` | 429 | A global, session, or route rate limit was hit; `Too many requests; please wait before retrying`. | "Too many tries in a short time. Wait a little, then try again." | Stop retrying. Wait for the window or use `Retry-After` / `X-RateLimit-Reset` when present. If it persists after a wait, support. | Yes, then support |
| `HTTP-405` | 405 | The route exists but not for this method; framework `Method Not Allowed`. | "This action is not available from this page." | Refresh or update the app. This is normally a client bug, not a citizen error. | No, support if repeated |
| `HTTP-404` | 404 | The path is not an API route; framework `Not Found`. | "This page or action was not found." | Check the link and update the app. Do not assume the citizen's data is gone. | Yes, if a stale link |
| `HTTP-500` | 500 | An unhandled server exception; production plain text `Internal Server Error`, not JSON. | "Something went wrong on our side. Try once more." For an upload, see `VAULT-06`: the file may or may not have been saved, so the sentence there asks the citizen to check the document list first. | Check the current draft, vault, or locker before retrying so a half-finished action is not repeated. If it happens again, support with the time and route. | Retry once, then support |

### Rate-limit windows

These are the defaults in `backend/app/core/config.py`; deployment may change them. Do not promise a specific wait time unless the response headers give one.

| Budget | Default | Applies to |
|---|---|---|
| Global per IP | 1200/hour | Every request except `/health` |
| Per session | 200/hour | Requests carrying the session cookie |
| Dev sign-in | 5/minute | `/auth/dev-signin`, development only |
| Pilot invite | 10/minute | `/auth/pilot-invite/consume`, pilot mode only |
| Passkey begin | 10/minute | Registration and login begin |
| Passkey finish | 20/minute | Registration and login finish |
| Upload | 30/hour | Upload and retry |
| Document content | 100/hour | Document downloads |
| Account export | 20/hour | `/auth/export` |

`memory://` is per process. With more than one worker, the effective limit is higher and inconsistent. That is an operations note, not a citizen recovery step.

## 7. Current web surfaces

This is what the citizen sees today. The last column is a future recommendation; this PR changes only this document.

| Surface | API calls | Current behaviour | Recommendation |
|---|---|---|---|
| Sign-in | `/auth/dev-signin`, passkey begin/finish | "Sign-in failed. Is the backend running?", "Passkey sign-in failed.", "Passkey registration failed." | "Is the backend running?" is developer language. Replace with "Could not sign in. Try again." and keep passkey steps separate. |
| Pilot invite | `/auth/pilot-invite/consume`, `/auth/mode` | Invalid, expired or used invite shows "This invite is invalid or has expired"; other failures say to ask for a re-issue; no token is echoed. | Keep the two invite sentences. A 429 or offline error must not be shown as "expired", because a re-issue will not fix connectivity. |
| Account | `/auth/export`, `DELETE /auth/account` | Shows the raw `ApiError.message` for export/delete, so 429 and 503 details appear; unexpected errors fall back to `API request failed: N`. | Map 429 and 503 explicitly; never show `API request failed: N`. |
| Vault | `/vault/documents` | Upload (`features/vault/uploadMessages.ts`): 403 reopens the consent gate with no message; 413 "That file is larger than 10 MB."; 415 "Supported types: PDF, PNG, JPEG, TXT."; 422 `File is empty` the empty-file sentence in `VAULT-05`; 401, 429 and any other 4xx a "RINAVI did not accept…" sentence (definitive refusal); 5xx, no connection and timeout the unconfirmed-outcome sentences in `VAULT-06`. All are shown as an alert, none shows `detail` or exception text, and the upload picker is cleared after every attempt. After an unconfirmed outcome the page re-reads the document list (an error in that read is ignored). Other messages: "Could not load your vault. Sign in and try again.", "Could not record consent.", "Could not delete the document." Deleting a document first asks for confirmation, which says the document and what RINAVI read from it are deleted, that profile values already saved stay and are marked "Needs re-check" unless corrected, that they are corrected or removed separately on the profile page, and that it cannot be undone. | Delete failure is still one generic sentence for every status; map 503 (`VAULT-04`) and 429. The cross-page mapper in section 11 is still open. An idempotency key (section 11, gap 5) would remove the duplicate-upload risk. |
| Applications | `/applications/drafts`, `/catalog/services` | Load failure is generic; 403 on create reopens the consent gate; other create errors are generic. | Keep the re-gate; add 429/500/network and a 404 service message. |
| Draft detail | fields, link, declaration, export, complete, delete | 422 on link is specific; 409 on export/complete says "Resolve the highlighted issues first"; everything else is generic. | Keep 409; map 404 unknown field/group, 422 document not available/suitable, 429, 500, and delete failures. |
| Locker | `/locker/cases` | Load failure is generic; 403 is handled by the tracking gate; event errors are "Could not record the update."; case and collection delete failures are "Could not delete the case." and "Could not delete your cases." | Map 404 case and 422 event; keep the gate and both erase paths. |
| Packet | `/locker/cases/:id` | "Could not load the packet." | Map 404 and 429; a missing packet is not a missing application. |
| Profile | `/profile/values` | Load, promote, confirm, correct, reject and the two delete routes are generic; delete failures are "Could not remove the value." and "Could not delete your profile values." | Map 404, 409, 422; distinguish "document not ready" from "value already confirmed"; keep both erase paths ungated. |
| Consent | `/consent/grants` | Load and withdraw are generic. | Map 404 and 422; explain that withdrawal is not deletion. |
| Catalogue | `/catalog/services` | 403 on start says "Allow application preparation first"; other failures are generic. | Keep 403; map 404, 429, and 500. |
| API wrapper | every request | Uses `detail` when present, else `API request failed: N`; a network failure or timeout is not wrapped and reaches the caller as the browser's own `TypeError` or `AbortError`. Only the vault upload handler tells these apart (section 4); on every other page they fall into that page's generic sentence. | Add a shared mapper for status, network, and timeout; do not parse `detail` as a code. |

## 8. Recovery playbooks

### 8.1 Signed out or session ended

- **AUTH-01**: no cookie. Sign in; the draft/application state is server-side and is not cleared by signing in. During the synthetic pilot, sign-in is a host-issued single-use invite: ask the facilitator for a new link rather than trying the dev form.
- **AUTH-02**: an expired or revoked cookie. Sign in again; do not keep retrying the same tab.
- If the citizen says "it keeps asking me to sign in", check whether cookies are blocked, whether they are in a private window, and whether the API origin is reachable. Do not ask for a password or OTP.

### 8.2 A permission is missing

- **CONSENT-01**: the route names the purpose. Send the citizen to the page that grants it: vault, profile, applications, or locker.
- Withdrawal stops access; it is not deletion. If the citizen wants erasure, use the separate delete action (document, draft, profile value, or account).
- If granting succeeds but the same 403 returns, check for an expired session first; 401 and 403 are different.

### 8.3 A draft will not export or complete

1. Read the `validation` array on the draft, not the HTTP body. The codes are in section 10.1.
2. Fix in this order: required fields, format, source linkage, declaration, checklist groups, unavailable documents.
3. Refresh after a profile change; a stale draft can hold a value that no longer matches the profile.
4. A 409 with no issues visible usually means a stale tab. Refresh, then retry once.

### 8.4 Upload or document processing

Sort the citizen's report into one of two kinds first, because they need opposite advice.

**Refused before storage (definitive).** RINAVI answered and the file was not accepted. It is safe to say so, and to ask the citizen to fix the cause and upload again.

- **413**: the file is over 10 MB. RINAVI has not saved it. Compress or split it.
- **415**: only PDF, PNG, JPEG, and TXT are accepted. Images are accepted, but OCR is not configured, so they usually land in Needs attention. A text PDF or TXT is the reliable path.
- **422 `File is empty` (`VAULT-05`)**: the file has no content at all. Do not call it an unsupported type and do not ask the citizen to convert it. Ask them to choose a document that has content. A file that has bytes but no readable text is accepted and shows Needs attention (`no_text_layer`, section 10.2); that is a processing result, not this refusal.
- **401**: the sign-in ended; the upload was not accepted. Sign in, then upload again.
- **429**: too many uploads in a short time (30 per hour by default); the upload was not accepted. Wait, then try again once.
- **403**: consent for document processing is no longer active. The page returns to the consent gate; grant it, then upload again.

**Outcome unknown (`VAULT-06`).** The browser lost the connection, waited 120 s with no reply, or got a 5xx. The file may or may not have been saved. Do not tell the citizen it was not saved, and do not tell them it was. Ask them to look at the document list first; the page has usually already refreshed it. If the document is there, they are done and must not upload it again. If it is not there, they upload once more. Uploading before looking is how the same document ends up in the vault twice (section 11, gap 5).

**Other rows**


- **VAULT-01**: refresh; if the record exists but the content is gone, upload again.
- **VAULT-04 / ACCOUNT-01**: the record is kept because the erase failed. Retry; do not tell the citizen it was deleted.
- If processing says Needs attention, read the note in section 10.2 before asking for a new upload.

### 8.5 Rate limited

- **HTTP-429**: stop. The limiter is protecting the service, not punishing the citizen.
- Wait for the window. Use `Retry-After` when present; otherwise wait a few minutes and retry once.
- Do not suggest a new account, a new browser profile, or a VPN to evade the limit.
- If a 429 persists after a reasonable wait, support can check whether the IP is shared (a household, office, or CSC) and whether the deployment uses a shared limiter store.

### 8.6 Delete failed

- **VAULT-04**: the document record is still there; the stored copy may still be there. Retry. Do not upload a duplicate until the first record is gone.
- **ACCOUNT-01**: the account is still there, but some files may already have been erased. Retry. Do not promise a clean rollback.
- If deletion keeps failing, escalate to engineering with the time and whether the item is a document or the account. Do not ask the citizen to re-upload evidence just to test deletion.

### 8.7 Server error or network failure

- **HTTP-500**: retry once after checking the current state. For an upload, check the vault first; a 5xx, like a timeout, can hide a successful save. The vault page already says so (`VAULT-06`) and refreshes the list.
- **Network/timeout**: the request may have succeeded. The web wrapper does not wrap these: a lost connection reaches the caller as the browser's `TypeError` and a timeout as `AbortError`. On the vault upload they become the two unconfirmed-outcome sentences in `VAULT-06` ("could not reach the server" and "did not get a reply in time"). On other pages they show that page's generic sentence, and a non-JSON 5xx shows `API request failed: N` in the wrapper's error message, which the vault upload never displays. Reload the list before repeating a create, upload, export, or complete.
- If the same action fails twice at the same route, escalate with the route, time, status, and whether the state changed.

### 8.8 A 404 on something the citizen owns

- Refresh the list first. A stale tab, a different account, or a deleted item all produce the same 404.
- For a draft, a 404 can also mean an old field or group id; refresh the draft.
- If the item is still in the database but every request 404s, escalate; do not ask the citizen to recreate it immediately.

### 8.9 Passkey problems

- **PASSKEY-01**: the challenge expired. Start the passkey flow again; do not reuse the old page.
- **PASSKEY-02 / PASSKEY-03**: verification failed. Retry once, then try another passkey or device.
- **AUTH-03**: the credential is unknown. Use another passkey; if none, support. There is no self-service account recovery today.
- **PASSKEY-05**: this authenticator is already registered. Sign in with it; register a second one only if the citizen wants a backup.

### 8.10 Complete raced

- **DRAFT-09**: check the locker before retrying. Complete is idempotent for an existing draft case: if the case exists, the retry returns it.
- Do not create a new draft to work around the race; that creates a second case and confuses the audit trail.

## 9. Support escalation

| Tier | Who | Handles | Does not handle |
|---|---|---|---|
| 0 | Citizen, with this page | Sign in again, grant permission, fix a field, choose a supported file, wait out a 429, retry a delete. | Editing the database, bypassing consent, promising a government outcome. |
| 1 | Pilot support | Identity/session confusion, consent, upload limits, repeated 4xx, first retry after 500/503. | Code changes, data repair, legal advice. |
| 2 | Engineering | Repeated 500, 503 delete failures, wrong 404, data mismatch, cross-account access, rate-limit configuration. | Citizen eligibility decisions, portal disputes. |
| 3 | Owner / grievance | Privacy incident, grievance/CPGRAMS path, official-portal escalation, policy decision. | Debugging a single request. |

**Ticket fields:** time (with timezone), route or page, HTTP status, the visible sentence, the action and its result, whether it was retried, browser/device, and the account email. **Never** include document contents, Aadhaar, OTPs, passwords, or passkey material.

The repository does not contain a pilot support address, phone number, or on-call rota. The owner must publish the pilot support channel before pilot. This document uses "pilot support" as a role, not an invented contact.

If a citizen reports seeing another person's data, stop the normal flow and escalate to Tier 3 immediately; do not ask for screenshots containing documents or Aadhaar.

## 10. Non-HTTP states that support will see

These are not HTTP errors. They appear inside a normal 200 response and must not be reported as API failures.

### 10.1 Draft validation codes

| Code | Current message | What it means | Citizen action |
|---|---|---|---|
| `field_required` | "This field is required." | A required field is empty. | Fill it; a profile value may need confirming first. |
| `field_format_invalid` | "Enter a valid <format> value." | Text, numeric, date (`YYYY-MM-DD`), or Aadhaar format failed. | Correct the format. Do not guess a date. |
| `unknown_format` | "This field cannot be checked automatically. Report it to support." | The pack declared a format the validator does not implement. | Support/engineering: pack bug. Do not ask the citizen to fix it. |
| `value_not_source_linked` | "This value comes from your profile. Correct it there, then refresh the draft." | The citizen retyped a value that is bound to a profile key. | Correct it in the profile, then refresh the draft. |
| `value_diverges_from_profile` | "This value no longer matches your profile. Refresh the draft." | The profile changed after the draft was filled. | Refresh the draft. |
| `value_diverges_from_profile` (value gone) | "This value is no longer a confirmed profile value. Refresh the draft to clear it, then enter it again." | The profile value was deleted or went stale (for example its source document was removed). | Refresh the draft (this clears the locked value), then enter or re-confirm it. |
| `declaration_missing` | "Confirm the declaration to finish the draft." | The declaration checkbox is not confirmed. | Read and confirm it; RINAVI does not confirm on the citizen's behalf. |
| `checklist_requirement_unmet` | "Attach at least one document to <group>." | An `at_least_one` group has no linked document. | Attach a suitable processed document. |
| `document_unavailable` | "An attached document is missing or no longer processed. Attach a different one." | A linked document was deleted, failed, or lost its content. | Re-upload or choose another document; refresh first. |

### 10.2 Document status and notes

| Status/note | Meaning | Citizen action |
|---|---|---|
| `quarantined` | The record exists but processing has not completed. | Wait briefly, then refresh. |
| `processing` | Processing is in progress. | Wait; do not upload the same file again. |
| `processed` | Text was extracted and a classification was set. | Use it in a draft. |
| `needs_attention` | Processing finished without a usable result. Read the note. | Follow the note; upload a clearer file if needed. |
| `rejected` | The status exists in the model, but no current code path sets it. | Do not promise this status; escalate if it appears. |
| `content_unavailable` | The record outlived its stored bytes. | Re-upload the document. |
| `ocr_not_configured` | The upload is an image and OCR is not configured. | Use a text PDF or TXT; an image will not yield fields. |
| `no_text_layer` | The file yielded no extractable text (a PDF scan, or a TXT with only whitespace). A zero-byte file never reaches this point: it is refused at upload with 422 `File is empty` (`VAULT-05`). | Use a text-based PDF or a TXT that has text. |
| `no_fields_detected` | Text was read, but no supported labelled fields were found. | Use the expected `Label: value` lines, or enter fields manually where the pack allows. |
| `extraction_failed: <Class>` | The parser raised, or its child process died (`ParserCrashed`, for example after hitting the memory cap); the class is stored, not the raw message. | Try another file; if it repeats with the same class, escalate to engineering. |
| `page_limit_exceeded` | More than 100 PDF pages. | Split the PDF. |
| `text_limit_exceeded` | More than 2,097,152 characters of extracted text (roughly 2 MiB of ASCII). | Split or reduce the document. |
| `parse_timeout` | PDF parsing exceeded 20 seconds. A slow document keeps the text read so far; a parse that never finishes is killed at 30 seconds and keeps none. | Try a smaller or text-based PDF. |

## 11. Known gaps and recommendations

These are observations from the current code, not changes in this PR. They are listed so this playbook does not pretend the surface is more uniform than it is.

1. **No stable machine-readable error code.** `detail` is sometimes a code (`unknown_group`) and sometimes prose (`Draft not found`). The IDs in this document are internal handles. Recommendation: add a stable `code` field to the error envelope and keep `detail` for humans.
2. **Passkey verification detail can echo the library's raw message.** The web sign-in page currently hides it behind a generic sentence, but the API response still carries it. Recommendation: replace it at the boundary with a generic passkey message; log the class only.
3. **429 and 503 handling is inconsistent across pages.** Account shows the raw detail; draft and the other pages fall back to generic messages. The vault upload now maps 401, 413, 415, 422, 429, 5xx, no connection and timeout itself (`uploadMessages.ts`, PR #288), but vault delete is still one generic sentence and no shared mapper exists. Recommendation: one shared status-to-sentence mapper.
4. **No request/correlation id.** Support cannot tie a citizen report to a log line. Recommendation: return a random request id in the error envelope and include it in logs; never include PII.
5. **Upload retries can duplicate a document.** A timeout can hide a successful save, and a retry creates a second record. Since PR #288 the citizen is told in the page itself that the outcome is unknown and to check the document list before trying again, and the page refreshes the list, which reduces the risk but does not remove it: nothing on the server recognises a repeated upload. Recommendation, still open: an idempotency key or a short duplicate window; until then, support tells the citizen to check the vault before retrying.
6. **A production 500 is plain text, not JSON.** The web wrapper handles it by status, but other clients cannot parse a detail. Recommendation: a JSON 500 envelope with a request id and no internal detail.
7. **No pilot support contact in the repo.** The role-based escalation is complete, but the owner must publish the channel before pilot.

## 12. Coverage and maintenance

| Area | Covered statuses |
|---|---|
| Identity/session | 400, 401, 404 (dev only), 409, 503 |
| Consent | 403, 404, 422 |
| Profile | 404, 409 |
| Catalogue | 404 |
| Applications/drafts | 404, 409, 422 |
| Locker | 404, 422 |
| Vault/uploads | 401, 404, 413, 415, 422 (`File is empty`), 429, 503; 5xx on upload as an unknown outcome |
| Framework/global | 400, 404, 405, 413, 422, 429, 500 |
| Browser-only | network failure, timeout (30 s; 120 s for an upload), non-JSON response, empty `detail` |

When adding an error:

1. Add its row here before or with the code change.
2. Give it a stable ID, a trigger, the exact current `detail`, a citizen sentence, a recovery step, and a self-service answer.
3. Add it to the web-surface table if a page needs to handle it.
4. Add a test that proves the status and `detail`, and a support walkthrough that finds the row without asking the author.
5. If it is a 5xx, include a request id when that exists; do not expose the exception.

## 13. Sources

Read on 2026-12-01 at `main` `be19232`:

- `backend/app/api/deps.py` — 401 and 403 guards.
- `backend/app/main.py`, `backend/app/core/rate_limit.py`, `backend/app/core/body_limit.py` — 413 and 429, security headers, no generic 500 handler.
- `backend/app/modules/identity/routes.py`, `webauthn.py`, `schemas.py` — passkey, dev sign-in, account deletion, export.
- `backend/app/modules/consent/routes.py`, `purposes.py`, `schemas.py` — grant, withdraw, four purposes, purpose validation.
- `backend/app/modules/profile/routes.py`, `service.py` — promote, confirm, correct, reject.
- `backend/app/modules/catalog/routes.py`, `loader.py` — service not found.
- `backend/app/modules/applications/routes.py`, `service.py`, `validator.py`, `schemas.py` — drafts, field/group/document errors, complete race, export gate, validation codes.
- `backend/app/modules/locker/routes.py`, `service.py`, `schemas.py` — case 404, event 422, apply-again.
- `backend/app/modules/vault/routes.py`, `service.py`, `validation.py` — upload 413/415, document 404s, delete 503.
- `backend/app/modules/documents/pipeline.py`, `extraction.py` — status notes and extraction limits.
- `apps/web/src/lib/api.ts` — `ApiError` and the `detail` fallback.
- `apps/web/src/features/**` — the current page-level messages in section 7.
- `docs/planning/v1-checklist.md` item 88 — the work-package scope.

Read on 2026-12-27 at PR #288 head `f35e326` (branch `fix/g8-citizen-error-recovery-ux`, not on `main` at the time of writing), for the vault upload rows only:

- `backend/app/modules/vault/routes.py` — upload order: 413, then `File is empty` 422, then 415, then storage and processing; a stored file is discarded if processing raises.
- `backend/app/modules/vault/validation.py` — `EMPTY_FILE_DETAIL`, `sniff_content_type` (an empty body has no type).
- `backend/app/modules/documents/pipeline.py` — a whitespace-only text body ends as `no_text_layer`.
- `apps/web/src/features/vault/uploadMessages.ts`, `VaultPage.tsx` — the citizen sentences, the 403 gate, the list refresh after an unknown outcome and the delete confirmation.
- `apps/web/src/lib/api.ts`, `apps/web/src/lib/vault.ts` — the 30 s and 120 s limits, the unwrapped network and timeout errors, the matching `EMPTY_FILE_DETAIL`.
- `apps/web/e2e/upload-recovery.spec.ts`, `upload-recovery.mobile.spec.ts`, `offline-recovery.spec.ts` — read to check what each browser test really does (recorded in `docs/evaluation/accessibility-audit.md`).

## 14. Acceptance for this playbook

- Every deliberate `HTTPException` and custom error code is in the catalogue.
- Every framework response the web app can receive is in the catalogue or the coverage table.
- Every row has a citizen sentence, a recovery step, and a self-service answer.
- No citizen sentence exposes a stack trace, internal class, raw verifier message, or secret.
- Support can find a row from a status and a page action in under a minute.
- The owner has reviewed the sentences and published the pilot support channel.
- The known gaps in section 11 are accepted, scheduled, or explicitly deferred; this document does not silently fix them.

This playbook is advisory and post-pilot. It does not block the pilot, and it does not replace the owner's grievance/CPGRAMS work under item 88.