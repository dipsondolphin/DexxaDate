# Moderation enforcement and appeals · 2026-11-06

The defined local backend/web module is implemented and verified. It provides report-backed account decisions, actual restrictions across the pilot services, private member appeals and independent staff review. It does not certify production moderation, automated screening, staffing or regulatory compliance.

## Acceptance checklist

- [x] Warnings leave access active; suspensions and bans actually restrict accounts.
- [x] A decision must reference an existing, non-dismissed participant report and its subject.
- [x] Staff accounts and self-directed decisions are excluded from this member workflow.
- [x] Current staff role, authenticator-confirmed session, password and fresh TOTP authorize enforcement.
- [x] Security can warn or suspend for 1, 3 or 7 days; Admin/Global Admin can also suspend for 14/30 days or ban.
- [x] Restrictive decisions atomically revoke all sessions and advance the account credential version.
- [x] New discovery, profile and shared media requests hide restricted accounts; new messages and relationship progression to them fail closed.
- [x] Suspension deadlines work without a worker; lifting/expiry never revives revoked sessions.
- [x] Credential-proven, owner-only decisions portal works while ordinary access is disabled, with MFA preserved.
- [x] Portal attempts are limited to six per email per 15 minutes, access expires in 10 minutes, and only hashed access tokens are stored.
- [x] Member reasons, updates and paged history exclude reporter identities and internal evidence/reviewer notes.
- [x] One appeal per decision, safe identical retries, and paged staff filters for restrictions and pending appeals.
- [x] A different Admin/Global Admin reviews appeals or lifts decisions, using fresh password/TOTP and current versions.
- [x] Grant/deny outcomes, notices and audit entries commit with their decision; conflicting or repeated reviews fail.
- [x] Separate, short-lived privacy-only sessions retain consent, export and deletion access without granting ordinary or staff access.
- [x] Own decision/appeal data enters private exports; account erasure removes owned records and fences prevent resurrection.
- [x] Browser QA covers appeal submission, independent review, restored access, private notes and phone layouts without horizontal overflow.
- [x] All 52 backend tests pass; TypeScript, production build and offline-shell generation pass. The expanded moderation test also verifies real shared-photo delivery before, during and after restriction.

Evidence: `tests/moderation-integration.test.mjs`, `tests/moderation-store.test.mjs`, `tests/erasure-integration.test.mjs`, `docs/account-appeals-mobile.jpg`, `docs/account-appeal-outcome-mobile.jpg`, `docs/account-decision-desktop.jpg`, `docs/moderation-staff-mobile.jpg`. Tests and browser fixtures use isolated, fictional accounts. Android was not changed or rebuilt.

## Member experience

From My account, choose **Account decisions & appeals**. Enter the account email/password and an unused authenticator or recovery code when MFA is enabled. This remains available during a suspension or ban; it does not sign the member into the dating services. Portal credentials/tokens remain in memory.

The member can read the explanation, deadline and review status, submit one appeal with 20–3,000 characters of context, acknowledge updates, and open Privacy & personal data. A privacy-only token is validated live at the gateway and auth service for an explicit privacy route list. It cannot access profiles, messages, sessions, MFA changes or staff tools, even after the restriction ends. Closing the portal revokes its privacy sessions. Password/version changes, deletion requests and decision lifts invalidate portal access; expiry and changed decisions prompt reopening.

An appeal does not automatically remove the restriction. A grant lifts that decision and asks the member to sign in again. A denial keeps the decision in force, subject to its original suspension deadline. Later independent staff review may still lift it. There is no promised review time, external message delivery or emergency response.

## Staff experience and transaction boundaries

Staff workspace → Report queue → Review record → **Account enforcement** opens a report-prefilled form. **Decisions & appeals** also provides a paged decision queue, active-restriction and pending-appeal filters, internal evidence and a case audit history.

Relationships owns the live staff roster and report reference. Auth checks that authority on every privileged read/write and refuses unavailable authority. Auth owns decisions, appeals, notices and their audit records in one SQLite transaction. No asynchronous distributed ban propagation is needed: every domain already consults auth for real-account sessions, while profile identities/media and recipient interaction checks consult the same account status authority. Role changes in the local roster affect the next staff request. Staff provisioning remains an operator-only action; there is no public role editor.

All enforcement writes require a current password and a fresh, single-use authenticator code; recovery-code sessions cannot open staff tools. The original decision maker cannot review an appeal or lift their own decision, including after promotion. Security cannot resolve appeals. Staff targets require a separate governance process that is outside this module, avoiding accidental removal of the last Global Admin.

Decision creation accepts a client UUID. An identical authorized retry returns the original decision; changed content with that ID conflicts. Simultaneous restrictive decisions are checked under `BEGIN IMMEDIATE`. Appeal review compares both appeal and decision versions. Direct lifting also settles a pending appeal to avoid a stale second outcome. Report queue status itself still does not impose a sanction or undo a member block.

## API

All routes below are prefixed `/api/auth/moderation`. Bodies are bounded JSON. Responses are private/no-store. Normal staff routes use the existing account Bearer token; portal routes use `X-Moderation-Access` and never accept it as an ordinary account session.

| Method and path | Input / behavior |
| --- | --- |
| `POST /access` | `email`, `password`, optional MFA `code`; returns 10-minute opaque `accessToken` and separate `privacySession` |
| `GET /decisions?before=cursor` | Owner-only 20-item page, effective restriction status and latest 30 private notices |
| `POST /cases/:id/appeal` | Current decision `version`, `body`; one appeal per owned decision |
| `POST /notices/read` | Displayed numeric `through` ID; newer notices stay unread |
| `POST /close` | Revokes the portal token and that account's privacy-only sessions |
| `GET /staff/cases?filter=all\|restricted\|appeals&before=cursor` | 30-item authorized page, internal evidence and appeal data |
| `GET /staff/cases/:id/audit` | Latest 100 case audit events, authorized staff only |
| `POST /staff/cases` | `reportId`, UUID `clientId`, `action` (`warning`, `suspend`, `ban`), `reasonCode`, member-visible `reason` (10–1,000), internal `note` (10–2,000), suspension `days` if applicable, current `password`, fresh TOTP `code` |
| `POST /staff/cases/:id/appeal` | Current appeal `version`, `caseVersion`, `outcome` (`grant`, `deny`), member-visible `response` (10–1,000), internal `note` (10–2,000), password and fresh TOTP |
| `POST /staff/cases/:id/lift` | Current decision `version`, member-visible `response`, internal `note`, password and fresh TOTP |

Policy reasons are `harassment`, `impersonation`, `financial-solicitation`, `inappropriate-content`, `other`. The internal relationship-context and account-status endpoints are scoped service calls and unavailable through the public gateway. Expected errors include 400 (validation), 401 (expired/revoked access), 403 (permissions/proof), 404 (foreign/missing decision), 409 (stale/duplicate conflicting operation), 429 (limits) and 503 (authority outage).

## Storage, privacy and operational limits

Decisions, appeals, notices and staff audit notes are in the auth SQLite store. Opaque portal tokens are stored only as SHA-256 digests; failed-login buckets use a secret-bound digest of the normalized email. There is no new worker or provider credential. Production needs database/volume encryption, restricted backup handling, reviewed retention policy and external tamper-resistant audit storage. Database operators can alter local SQLite records.

Personal exports include only the member's reasons, submitted appeals, visible outcomes and notices. They exclude report IDs, reporter identity and internal notes. Erasure deletes owned moderation records, invalidates access, and anonymizes staff attribution on other members' retained records. Pending appeals stop the erasure worker at its safety check; an operator must resolve the appeal or apply the existing reviewed hold process before destructive work. A ban is not an automatic permanent legal hold.

Restrictions apply to subsequent authorized requests. Bytes already delivered to another browser, work already committed, existing copies and backups cannot be remotely recalled. Existing peer-authored safety/conversation history remains available for reporting; sending and progression stop. A new sign-in is required after restoration; prior voluntary blocks and closed connections remain in force.

Automated text/image/video decisions, evidence attachments, post-publication per-item takedown/restoration, real-time staff alerts, anti-re-registration identity bans, regional moderation teams, appeals escalation/service levels and independent production security review remain outstanding. AI stays inactive. Original-media retention and the planned direct-WebRTC/separate-TURN call policy are unchanged. Android remains last after major backend/web coding.
