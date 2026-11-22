# Operational module status

| Module | Current state |
| --- | --- |
| Global Admin | Restricted staff workspace: report queue, support inbox and staff audit trail |
| Admin | Report review and support inbox; no staff-role management or regional scopes |
| Support | Member ticket submission/history, private staff inbox, reply and status updates |
| Security reviewer | Report/media review and report-backed warnings or suspensions up to seven days; no support tickets, bans or appeal resolution |
| Account security | Revocable short-lived sessions, current-password confirmation for global logout/password changes, private security activity, ownership checks, request limits and server-side role checks; authenticator MFA and staff factor enforcement implemented; production hardening remains |
| Security operations | No SIEM, incident response or staffed monitoring |
| Emergency assistance | No live SOS, dispatch or trusted-contact delivery |
| Notifications | Persistent private in-app inbox, unread badge, pagination and read acknowledgements; no push, email or SMS pipeline |
| Reporting / flagging | Persistent participant reports, reporter status history and restricted review queue |
| Blocking | Server-enforced block, decline and final connection closure |
| Moderation | Report-backed warnings/suspensions/bans, live cross-service enforcement, private appeals and independent fresh-MFA review; automated screening and production staffing remain |
| Hospitality review | Applications and drafts remain pending; approval/activation outstanding |
| Account erasure | Global Admin review, holds/release, fresh password/TOTP approval, durable processing/retries, per-store receipts and database resurrection fences; see ACCOUNT-ERASURE.md for the exact scope |

## Local staff access

Run the local stack once to initialize the schema. An operator with filesystem access can assign an existing account using:

```sh
node scripts/staff-access.mjs grant ACCOUNT_ID global_admin
node scripts/staff-access.mjs revoke ACCOUNT_ID
```

Roles: `global_admin`, `admin`, `support`, `security`. The tool verifies the account exists in the auth database. Optional AUTH_DB_PATH and RELATIONSHIP_DB_PATH select matching databases. No public role-management API exists, and no account is automatically assigned. Revocation is checked on the next staff request, independent of token expiry.

Account sections contain Support and Staff workspace. Ordinary members receive an access-denied response from staff APIs even if a client submits a role claim. Service-scoped tokens cannot use staff access. Support tickets and reports remain in the relationships service database to keep case updates and audit writes atomic.

Review updates require the current integer version, a valid status and an internal decision note. Conflicting edits return HTTP 409. Ticket replies are visible only to the ticket owner and authorized ticket reviewers. Internal notes are restricted to the Global Admin audit view. Report status changes never unblock members, reopen connections or impose account sanctions.

Queue reads, case updates and operator role changes are recorded. Audit entries are append-only through application APIs, but database operators can alter the SQLite file: this is not a tamper-proof compliance archive. Queue/history views currently return the latest 100 records. Report/support queue pagination, regional scopes, encrypted storage, retention controls and external audit delivery remain. The separate enforcement/appeal queues now paginate and require dedicated fresh password/TOTP for decisions. Operators must arrange actual staffing; saving a ticket or report does not promise a response time.

## Validation

Integration tests cover role spoofing, service-token exclusion, private ticket history, role boundaries, concurrent edits, member-visible replies/status, immediate revocation and persistence after service restart. Mobile browser QA verifies member ticket submission and denial of privileged access; staff mutation workflows are verified through API integration tests. Browser QA additionally verifies independent appeal review and the member-visible outcome at desktop and phone widths.

## Assignment, escalation and notifications

Admins may assign a case to any current staff member with access to that case type. Support/Security reviewers may claim an unassigned case or release their own case. A reviewer cannot edit another assignee's case; Admins retain override authority. Priority is normal/high/urgent. Escalation is an internal flag only: it does not send an external alert or dispatch emergency services. Routing requires a decision note and current version, and writes its audit entry atomically.

The private notification inbox stores support receipts, changed support replies/status, changed report status, and staff assignments. Messages contain generic text and a case reference, never report evidence, internal notes or support bodies. Case changes and notifications commit together; stable event keys prevent duplicate writes. Only the owner can list or acknowledge an update. Each page contains up to 30 records using a stable ID cursor. Read-all includes a through-ID so newer arrivals stay unread. Staff revocation prevents opening privileged case data even if an old generic assignment notice remains in their inbox.

The bell polls every 30 seconds while the page is visible. No WebSocket, browser push, email or SMS delivery exists yet. Queue views still return the latest 100 cases. Browser QA verified a support receipt, unread badge and read acknowledgement; API tests additionally cover assignment authority, inappropriate assignees, notification privacy, cursor pages and read-all arrival races.

Account session controls are documented in [ACCOUNT-SECURITY.md](ACCOUNT-SECURITY.md). Staff role revocation remains immediate through the staff roster; account session revocation is checked independently by the auth authority.

All privileged API calls now require an authenticator-confirmed session in addition to the staff roster role. Enabling MFA does not grant a staff role. Recovery-code sessions cannot open staff tools. See [MFA.md](MFA.md).

Account email confirmation and forgotten-password recovery are now implemented with local encrypted previews and an inactive live sender adapter. These do not provide support-ticket email notifications or emergency delivery. See EMAIL-RECOVERY.md.

Account text conversations now support unread counts, generic message notifications and direct report/block/close controls. Moderation staffing, automated content screening, calls/media and native push remain outstanding; see MESSAGING.md.

Android 0.2.0 also includes the private member support inbox, ticket creation/status/replies and notification read acknowledgements. Interest requests, accepted/declined connections and progression changes create generic in-app notices. These do not activate external alerts, staffing or emergency dispatch. See CONNECTION-JOURNEYS.md.

Photo review is available to authenticator-confirmed Global Admin, Admin and Security staff. Support cannot access it, and staff cannot approve their own images. Decisions are versioned and audited; owner sharing stays off after approval/reapproval. See [photo operations and limits](PRIVATE-PROFILE-PHOTOS.md). Production staffing, automated screening, case preservation/appeals and review service levels remain outstanding.

Video introductions use the existing role/MFA-gated media review controls, with private normalized MP4 playback and separate video queues. Original-file cleanup is automatic after 90 days; operators must monitor codec availability, job heartbeat, storage ceilings and failed work. See [video and retention operations](VIDEO-INTRODUCTIONS.md). Report-backed enforcement and independent appeals are now implemented; see [acceptance, routes and operations](MODERATION-ENFORCEMENT.md).


Identity review is available to authenticator-confirmed Global Admin/Admin/Security staff. It exposes minimal status/consent metadata, supports fresh-password/TOTP rechecks and reverification, and cannot manually approve a badge. Live provider activation, permissions, country/privacy review and staffing remain pending. Provider cleanup is queued and checked separately from local erasure; reviewed holds pause new cleanup requests. See [identity activation and operations](IDENTITY-VERIFICATION.md).
