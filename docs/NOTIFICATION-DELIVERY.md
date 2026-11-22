# Notification preferences and optional delivery

Defined backend/web module acceptance: **20/20 checks passed (100% of this scope)**. Status: **implementation complete, external activation pending**. This is not a production email launch or completion of the full notification specification. Android remains deferred; AI remains inactive.

## Member experience

Notifications has separate message/connection bell mutes, category filters, private history and category-scoped read acknowledgements. Muted social notices stay in history. Support, safety and account in-app notices cannot be muted by these controls. Counts reflect all unread alerts; the selected category filters the displayed history.

Optional emails default off. Members explicitly choose messages, connections, support and/or safety case updates, then confirm the current notice before saving. Choices are versioned and recorded; stale saves return 409. There is no historical backfill when opting in. These choices are separate from password/MFA recovery and optional product-news consent. No marketing, push, SMS or emergency dispatch is implemented by this module.

Quiet hours use a recognized IANA city time zone, with daytime, overnight and daylight-saving handling. Only external email/preview processing pauses; the private in-app inbox remains available. New jobs can wait up to 20 hours, so a long quiet period can cause an update to expire. Email addresses must already be confirmed in Account security. Unconfirmed addresses block delivery until resolved and explicitly retried while still eligible.

Normal preview mode is **local**: encrypted owner-only previews replace emails, and no provider call is made. Emails always contain the fixed subject “An update is waiting in Solace” and a generic canonical app link. They never include names, sender details, conversation text, support/safety case text, photos or voice recordings. No per-job recipient or destination URL can be supplied by a member or worker. The provider necessarily receives a confirmed recipient address only after explicit live activation.

## Outbox and broker

Relationships captures an opted-in event in the same SQLite transaction that creates the in-app notification. Jobs contain opaque references/category metadata, not private message bodies. A stateless worker polls every 15 seconds and leases one ready job at a time. Leases are 60 seconds and only their SHA-256 digests are stored. Current account availability, session authorization, preferences, unread state and social participants/identity/block/pause boundaries are checked before handoff. Auth resolves the confirmed address and independently requests a current source permit twice before attempting a new send.

Auth stores an immutable, separately AES-256-GCM-encrypted email payload bound to job and account. A stable provider idempotency key and unchanged body support retry recovery. Local mode never invokes the provider adapter. Live mode uses the fixed Resend endpoint; no runtime endpoint override exists. Successful provider acceptance is recorded and the encrypted payload is deleted; local payloads and unsuccessful payloads expire after 20 hours with minute cleanup. Receipt/job metadata is retained for up to 30 days. Consent choices/history persist until account erasure.

Resend keeps an idempotency key for 24 hours. New send attempts end after 20 hours. “Provider accepted” records the provider's acknowledgement. Inbox delivery, reads and bounces are separate events. [Resend idempotency documentation](https://resend.com/docs/dashboard/emails/idempotency-keys)

If a worker loses the result, it checks the broker's saved receipt before attempting another send. This check can recover the final attempt, including after the member reads the update or for up to one hour after the send window ends. It never contacts the provider. If no acceptance can be confirmed and sending must stop, history says the outcome is uncertain. The broker stores an accepted receipt and removes its encrypted payload in one transaction.

The broker counts up to six sends or local previews. Quiet hours and temporary authority failures at either permission check defer without spending an attempt. Provider errors that can be retried use an exponential wait starting at 60 seconds. A longer valid Retry-After from the provider is saved across restarts and respected within the job window. Permanent failures stop. New jobs are bounded to 1,000 unfinished globally, 10/hour and 40/day per account. Message emails group to one job per conversation/account per 15 minutes. In-app updates remain available when email is delayed or suppressed. [Resend rate-limit headers](https://resend.com/docs/api-reference/rate-limit)

Reading, opting out, blocking or cancelling suppresses unfinished eligible jobs. In-flight sends already accepted by a provider cannot be recalled. Closing an account aborts the source request and removes its notification rows at erasure; a provider request already in flight can still finish externally. No claim of emergency response or guaranteed delivery is made.

## API

All public routes go through the same-origin proxy and require a current member session. Privacy-only sessions and service scopes cannot use member delivery routes.

| Service | Method and path | Contract |
| --- | --- | --- |
| relationships | GET /notification-preferences | Current booleans, quiet minutes/time zone, version and noticeVersion |
| relationships | PUT /notification-preferences | Full current state plus consent:true when emailEnabled; saves a new version |
| relationships | GET /notifications?category=messages | Categories: messages, connections, support, safety, staff; existing cursor/unread filters retained |
| relationships | POST /notifications/read-all | through notification ID; optional category limits the acknowledgement |
| relationships | GET /notification-deliveries?before=cursor | Own 20-row history; opaque pagination cursor |
| relationships | POST /notification-deliveries/:id/cancel | Request cancellation of own unfinished job |
| relationships | POST /notification-deliveries/:id/retry | Own blocked, unexpired, opted-in job with attempts remaining only |
| auth | GET /notification-delivery | Mode, configured/live flags and own confirmed-email state |
| auth | GET /notification-delivery/:id/preview | Own unexpired local preview; no address, sender, key or provider fields |
| relationships | GET /staff/notification-delivery?status=blocked | Status counts, last worker heartbeat and latest 30 sanitized jobs |
| relationships | POST /staff/notification-deliveries/:id/cancel or retry | Staff role + authenticator-confirmed session + note of 5–500 characters; audited |

Writable preference fields are messageAlerts, connectionAlerts, emailEnabled, emailMessages, emailConnections, emailSupport, emailSafety and quietEnabled (booleans), quietStart/quietEnd (integer minutes 0–1439), timeZone, version, noticeVersion and consent. Equal start/end is invalid when quiet hours are enabled. Unknown fields are rejected. Default times are 22:00–07:00 UTC with quiet mode off.

Status values are queued, leased, retry, blocked, failed, accepted, preview and cancelled. Members see sanitized reasons and timing, never lease secrets. Admin, Global Admin and Support roles can access delivery operations only with current TOTP-confirmed MFA. Security alone does not grant this queue. Operators cannot view another account’s email preview or override opt-out. Private signed source run/permit and auth handoff routes are inaccessible through the public gateway.

## Privacy and deployment

Own exports include notification choices, consent history and sanitized jobs/receipts; local preview exports omit destination/sender addresses and provider credentials. Erasure deletes preferences, consent history, jobs, receipts and encrypted payloads, and SQL fences prevent resurrection. The existing legal-hold/review deletion flow still applies. Exporting or erasing a local row does not remove an email already accepted by an external provider.

The local launcher preserves the existing eight encryption keys and adds .local/notification-key for auth only. Six workers now run: erasure, export, video, identity, billing and notification delivery. The new worker receives no encryption/provider key, only its scoped signing authority and relationship-service URL. Compose adds the worker and auth-only configuration/mail egress; the existing pilot installer generates a separate key. Neither installer nor Compose was executed here because Docker and Bash are unavailable on this Windows host; configuration was inspected. Actual Ubuntu/container/TLS/network/backup operation still needs validation.

See [safe configuration defaults](../ops/notifications.env.example). Normal defaults are local previews in start-local/installer and disabled in Compose unless configured. Live activation requires mode=resend, NOTIFICATION_LIVE_ENABLED=true, a separate 64-hex encryption key, an HTTPS canonical app origin, a verified sender and a separate provider key. Provider permissions, deliverability/domain setup, bounce/complaint webhooks, retention review, monitoring, load testing and production operational sign-off remain. No real provider email was sent during this implementation.

## Delivery recovery verification

Local integration tests cover an unacknowledged preview across a relationship-service restart, recovery of the final recorded acceptance after expiry and reading, and stopping an uncertain handoff when the update is read or the send window ends. Broker tests cover final-permit quiet hours and outages, persistent provider delays, and reuse of the original payload and request key after restart. Provider responses are simulated.

## Validation

- 121 tests passed in the full backend regression run; ten focused notification tests passed across unit/integration coverage. Additional active-lease/window assertions passed in the focused unit rerun.
- Production TypeScript/Vite/offline build passed. The notification interface is lazy loaded; account/API responses remain outside the offline cache.
- Actual browser UI QA at 390px and 360px: consent gate, persisted mute, unread count/history, support-created worker preview, generic preview content, real authenticator login, required recovery note and successful local retry. Both widths had no horizontal overflow.
- Normal localhost:4173 preview has nine healthy web/API listeners and six workers. Eight prior key-file hashes remained unchanged, and the new notification key was validated. External notification delivery remains local; identity, payments and calls remain off. Startup worker-unavailable lines occurred before service readiness; subsequent worker heartbeat was checked.
- Fictional confirmed-email/identity conditions existed only in an isolated QA store. The normal account remains unverified with unconfirmed email and optional email off. No real identity or email-confirmation bypass was introduced. Yoruba navigation and English fallback were preserved. Android was not built or changed.

| # | Scoped acceptance check | Evidence |
| --- | --- | --- |
| 1 | Account-owned choices default optional email off and reject scoped/other-owner access | services/notification-store.mjs, tests/notification-integration.test.mjs |
| 2 | Social bell mutes retain history; category filters and category-scoped read-all work | src/Notifications.tsx, services/operations.mjs, tests/notification-integration.test.mjs |
| 3 | Versioned explicit category consent, stale-write conflicts and current notice checks | services/notification-store.mjs, tests/notification-delivery.test.mjs, tests/notification-integration.test.mjs |
| 4 | Transactional new-event outbox with no retroactive sends | services/notification-store.mjs, tests/notification-integration.test.mjs |
| 5 | Fixed generic external content contains no names, message/case bodies or media | services/notification-broker.mjs, docs/notification-preview-mobile.jpg |
| 6 | Fresh account, identity, relationship, pause and block checks fail closed | services/notification-delivery.mjs, tests/notification-integration.test.mjs |
| 7 | Recognized IANA quiet hours including overnight and daylight-saving cases | tests/notification-delivery.test.mjs, src/NotificationDelivery.tsx |
| 8 | Auth-only confirmed email resolution and blocked-address recovery | services/notification-broker.mjs, tests/notification-integration.test.mjs |
| 9 | Separate-key account/job-bound encryption and owner-only local previews | services/notification-mail-store.mjs, tests/notification-delivery.test.mjs |
| 10 | Hashed expiring leases, interrupted-worker recovery and terminal receipts | services/notification-delivery.mjs, tests/notification-integration.test.mjs |
| 11 | Bounded exponential retries and fixed-endpoint provider error classification tested with mocks | services/notification-broker.mjs, tests/notification-delivery.test.mjs |
| 12 | Immutable encrypted provider payload and stable idempotency key across retries | services/notification-broker.mjs, tests/notification-delivery.test.mjs |
| 13 | Quiet hours and account-authority outages defer without spending attempts | tests/notification-integration.test.mjs |
| 14 | Opt-out, read acknowledgements, blocks and member cancellation suppress pending sends | services/notification-delivery.mjs, tests/notification-integration.test.mjs |
| 15 | Role/MFA-protected queue, sanitized status and note-required audited recovery | src/NotificationDelivery.tsx, tests/notification-integration.test.mjs, docs/notification-operations-mobile.jpg |
| 16 | Queue/rate/grouping limits, 20-hour window and 30-day job/receipt retention | services/notification-store.mjs, tests/notification-delivery.test.mjs |
| 17 | Own consent/history and local previews export without leases, addresses or provider secrets | services/privacy-export.mjs, tests/notification-integration.test.mjs |
| 18 | Account erasure removes notification tables and fences resurrection | services/erasure-fence.mjs, tests/erasure-integration.test.mjs |
| 19 | Actual 360px/390px browser settings, preview, muted counts and staff recovery QA | docs/notification-settings-mobile.jpg, docs/notification-preview-mobile.jpg, docs/notification-normal-preview.jpg, docs/notification-operations-mobile.jpg |
| 20 | 121 full regression tests, production build, nine healthy services, six workers and preserved keys | docs/NOTIFICATION-DELIVERY.md, scripts/start-local.mjs |

![Private local preview on mobile](notification-preview-mobile.jpg)

Live notification email, bounce and complaint handling, and native push remain separate release work.
