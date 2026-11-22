# Fraud risk review and abuse signals

Open **My account → Staff workspace → Fraud review** with an authenticator-confirmed Global Admin, Admin or Security session. The report queue uses existing financial solicitation and impersonation reports, plus the new suspected romance scam report reason. Money requests are an established romance scam signal. A report still needs review and corroboration. [FTC guidance on romance scams](https://consumer.ftc.gov/consumer-alerts/2025/06/did-new-online-friend-ask-money-odds-are-its-scam)

The **Member reports** view groups findings by source reference. A case shows how many different members submitted eligible fraud-related reports about the account over the last 30 days. Duplicate reports by the same member count once and dismissed reports are excluded. Staff open written evidence explicitly. Queue rows and case summaries omit the report body and reporter identity.

The **Document conflicts** view shows rejected duplicate-document attempts from the live identity workflow while the source record is available. It omits document fingerprints, provider session identifiers, provider response data and test-mode results. Review outcomes live in the same service as their source. Both queues hide cases involving the reviewer as the subject or the original reporter.

Staff can move a case into review, escalate it for further review, close it, or reopen a closed case. An update requires the current review and source versions plus an internal note. The status and audit event commit together. The report handoff opens Decisions & appeals with the source reference filled in. Account enforcement follows the existing moderation process.

The **Network signals** view uses separately consented comparisons and a configured offline data feed. [Network risk review](NETWORK-RISK.md)

## API

The base path is `/api/relationships/staff/fraud` for member reports and `/api/auth/identity/staff/fraud` for document conflicts. Both use the existing staff role and current session checks.

| Request | Behavior |
| --- | --- |
| GET base with `?status=all&before=CURSOR` | Up to 30 items, with an older-page cursor |
| GET base `/:reference` | Case state, review history and distinct reporter count for member reports |
| GET report base `/:reference/evidence` | Original report text and status, with an audited evidence read |
| PATCH base `/:reference` | Update with `status`, `version`, `sourceVersion` and a 10–1,000 character `note` |

Queue filters are `all`, `new`, `reviewing`, `escalated` and `closed`. A changed source or review version returns HTTP 409. Dismissal or identity redaction removes the signal from review. Erasure clears stored dispositions and removes or anonymizes associated audit material through the existing data lifecycle.

## Verification

All 125 regression tests and the production build passed. Coverage includes a real report request, a duplicate-document rejection from the fictional provider workflow, role and MFA enforcement, explicit evidence access, pagination, concurrent review, and erasure. Mobile browser QA at 360px and 390px exercised the queue, evidence view, escalation, history and report handoff with fictional accounts.

The refreshed local preview has nine healthy services and six workers. The feature uses the existing provider activation settings. [Mobile queue](fraud-review-queue-mobile.png) · [Mobile review](fraud-review-mobile.png)
