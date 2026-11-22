# Module completion

Each module has its own verified scope. Independent builds can run in parallel, with Android following the major backend and web work. Module completion is separate from full-platform readiness.

## Account-owned active-store erasure

13/13 checks passed (100% of defined module acceptance). Status: complete.

Scope: Current six account stores, with preserved third-party authored records and a minimal technical resurrection denylist. Not full platform/privacy compliance or physical backup destruction.

- [x] Owner intent, fresh authentication and immediate access disable
- [x] Cancellation before removal, with queued-work cancellation
- [x] Global Admin authority and authenticator-confirmed session
- [x] Fresh password/TOTP, version, note and explicit permanent confirmation
- [x] Holds persist across cancellation and re-request
- [x] Safety and active-reservation blockers
- [x] Current service permit, no public service bypass
- [x] Concurrent leases, restart, expired leases and replay recovery
- [x] Bounded retries and authorized manual recovery
- [x] Six validated store receipts and auth removed last
- [x] Late-write denial in all six account stores
- [x] Preservation of other members’ messages, credits and history
- [x] Staff web layouts, actual worker CLI and local heartbeat

[Acceptance details](../docs/ACCOUNT-ERASURE.md). Next module: large-asynchronous-personal-data-exports.

## Background personal-data exports

12/12 checks passed (100% of defined module acceptance). Status: implementation_complete.

Scope: Private, bounded exports of account-owned records in the six current stores. Consistent within each store; not a global atomic snapshot or full legal subject-access process.

- [x] Owner-only actions and public service-token rejection
- [x] Fresh password/MFA and code replay rejection
- [x] More than 1000 rows with immutable per-store snapshots
- [x] Job-bound authenticated encrypted pages and key envelopes
- [x] Concurrent leases, restart and expired-lease recovery
- [x] Outage backoff, bounded attempts and confirmed retry
- [x] Six-store manifest and private streaming through both proxies
- [x] Corruption rejected before any download
- [x] Expiry, cancellation, credential rotation and request limits
- [x] Bounded pages, records, storage and oversized-capture rollback
- [x] Six-store export cleanup and resurrection fences
- [x] Actual worker CLI, phone/desktop layouts and browser download

[Acceptance details](../docs/PERSONAL-DATA-EXPORTS.md). Next module: private-profile-media-storage-and-access.

## Private profile photos

12/12 checks passed (100% of defined module acceptance). Status: implementation_complete.

Scope: Bounded normalized photos, encrypted storage, manual review and authenticated owner-controlled sharing in the local pilot. Video/voice, automated moderation and production media operations remain separate.

- [x] Bounded uploads through web, gateway and profile service
- [x] Still-image checks, orientation, metadata removal and output limits
- [x] Account-bound encrypted chunks and integrity checks
- [x] Six-photo/hourly limits, safe retries, reorder and removal
- [x] Quarantine, approval and explicit verified-owner sharing
- [x] Fresh role/MFA session, no self-review, versions and audit
- [x] Private content, block/hide checks and accepted connections
- [x] Approval withdrawal removes member access
- [x] Multi-chunk own-image exports through both workflows
- [x] Media cleanup, reviewer anonymization and resurrection fences
- [x] Restart, missing keys, corruption and authority outage behavior
- [x] Desktop/phone gallery, actual upload and staff review

[Acceptance details](../docs/PRIVATE-PROFILE-PHOTOS.md). Next module: video-introductions-30-seconds-2mb.

## Video introductions and original-file cleanup

14/14 checks passed (100% of defined module acceptance). Status: implementation_complete.

Scope: Bounded 30-second/480p/2 MB video processing, private review/playback/sharing, and 90-day original cleanup in the local pilot. Not production codec isolation, global delivery or full legal retention sign-off.

- [x] Bounded source bytes, type, duration, pixel/track/frame-rate checks
- [x] Real 30-second encoding obeys 2 MB / 480p / 24 fps / codec limits
- [x] Landscape, portrait, WebM, optional audio and metadata normalization
- [x] Encrypted staging, normalized clips and retained originals
- [x] Persistent exclusive leases, concurrent calls and restart recovery
- [x] Retries, tool outages, rate limits, cancellation and expiry
- [x] Private staff review and explicit verified-owner sharing
- [x] Authenticated range playback and current safety checks
- [x] 90-day originals without deleting optimized copies
- [x] Completion/error/cancellation scratch cleanup
- [x] Own MP4 and original reconstruction in private exports
- [x] New media records cleared by erasure and protected by fences
- [x] Queued processing, native playback, review/sharing and mobile layout
- [x] Actual worker CLI, verified local codec tools and full regression/build checks

[Acceptance details](../docs/VIDEO-INTRODUCTIONS.md). Next module: moderation-enforcement-and-appeals.

## Account enforcement and independent appeals

16/16 checks passed (100% of defined module acceptance). Status: implementation_complete.

Scope: Report-backed, manually reviewed account warnings/suspensions/bans, private appeals and protected privacy access in the local backend/web pilot. Automated content analysis, production staffing, regional governance and full compliance remain outside this module.

- [x] Report-bound warnings, timed suspensions and bans with policy explanations
- [x] Live staff role boundaries, staff-target/self exclusions and fresh password/TOTP
- [x] Atomic revocation across domain services and invalidation of prior login authority
- [x] Restricted profiles and actually shared photo bytes stop being delivered
- [x] Recipient checks stop new messages and progression while preserving reporting
- [x] Worker-independent deadlines and no revival of revoked sessions
- [x] Owner-only credential/MFA portal with hashed tokens, expiry and attempt limits
- [x] Private member-visible explanations, notices and paged decision history
- [x] One appeal per decision, identical safe retries and conflicting retry rejection
- [x] Independent fresh-MFA grant/deny/lift with version conflict checks
- [x] Atomic decision/appeal notices and staff-only case audit history
- [x] Live-validated privacy-only sessions never grant ordinary member/staff access
- [x] Own decision and appeal data exported without internal notes or reporter identities
- [x] Owned moderation cleanup, pending-appeal safety check and resurrection fences
- [x] Browser appeal submission/review/outcome and responsive phone screens verified
- [x] All 52 regression tests plus expanded moderation checks and production build pass

[Acceptance details](../docs/MODERATION-ENFORCEMENT.md). Next module: identity-verification-integration.

## Identity authority and hosted-provider integration code

19/19 checks passed (100% of defined module acceptance). Status: implementation_complete_activation_pending.

Scope: Local backend/web code, safety/privacy authority and fictional-provider acceptance QA. Actual provider onboarding, real credential activation and independent live verification are separate and still pending.

- [x] Dedicated mode-matched keys, HTTPS origin, country scope and explicit live activation gates
- [x] Password/MFA proof, consent notice version and bounded owner-only attempts
- [x] Pinned provider API, bounded requests and safe hosted-link validation
- [x] Exact raw bytes/signatures through both proxies, freshness, binding and replay handling
- [x] Provider retrieval and session/account/report/mode binding before decision
- [x] Live camera/selfie, adult age, required details and expiry checks
- [x] Secret-protected fingerprints reject same-document reuse across accounts
- [x] Test outcomes and raw flags/token claims never create verified authority
- [x] Live evidence and deadlines apply to discovery/media and both messaging participants
- [x] Fresh sign-in after approval/revocation; changed pending credentials cannot approve
- [x] Trusted live underage result restricts access and retains appeal/privacy portal
- [x] Role/fresh-MFA-protected queue, recheck and reverification without manual badge approval
- [x] Durable leases, idempotent creation, bounded retries and health heartbeat
- [x] Withdrawal and final auth erasure wait for confirmed provider cleanup
- [x] Reviewed retention hold prevents new provider-redaction requests
- [x] Minimal exports, erased owned identity records and resurrection fences
- [x] Phone consent/queue/handoff/test-result/return/disabled-state workflows verified
- [x] Auth-only provider secrets, persistent fingerprint key and separate worker configuration
- [x] 60 regression checks and expanded identity/erasure checks plus production build pass

[Acceptance details](../docs/IDENTITY-VERIFICATION.md). Next module: payments-and-subscription-billing.

## Hosted checkout and subscription billing code

20/20 checks passed (100% of defined module acceptance). Status: implementation_complete_activation_pending.

Scope: Local backend/web code and fictional-provider acceptance QA: three prepaid providers, opt-in Stripe recurring billing, protected member/staff controls, reconciliation safeguards and privacy/erasure. Actual merchant activation, refunds/dispute operations and broader monetisation remain separate.

- [x] Mode-matched private keys, HTTPS/country/USD scope and separate live/price approval gates
- [x] Immutable server USD quotes, expiry including legacy null rejection and local-estimate separation
- [x] Current notice, explicit billing mode, fresh owner password/MFA and code replay rejection
- [x] Owner-bound request IDs, one unfinished checkout and bounded plan/advance-period purchases
- [x] Encrypted owner-only hosted URLs, approved origins and credential/account recheck
- [x] All three approved prepaid adapters verify exact USD amount, owner, reference and mode
- [x] Raw signatures through both proxies, freshness where supported and durable replay checks
- [x] Test payments stay separate and never grant a paid membership
- [x] Unique receipts and calendar paid periods prevent duplicate duration grants
- [x] Stripe invoice-bound periods; failed/unpaid renewals do not extend access
- [x] Versioned provider-confirmed renewal stop preserves already-paid coverage
- [x] Restricted privacy-only read/cancellation without ordinary account access
- [x] Durable out-of-order dispute signals, conservative review holds and renewal shutdown
- [x] Missing callbacks, provider outages, bounded retries and expired worker lease recovery
- [x] Current billing staff roles, read-only Support and fresh password/TOTP for retry
- [x] Deletion queues immediate recurring shutdown; erasure waits for confirmed cleanup
- [x] Minimal own export projections, separated financial retention and resurrection fences
- [x] Phone recurring purchase/test receipt/cancellation/Free state and desktop/off/fallback layouts
- [x] Persistent local key, membership-only provider secrets, internal worker and Compose/installer configuration
- [x] 71 backend checks and production build pass; normal preview and five workers run with payments off

[Acceptance details](../docs/PAYMENTS-AND-BILLING.md). Next module: real-time-messaging-and-presence.

## Real-time web messaging and optional activity sharing

20/20 checks passed (100% of defined module acceptance). Status: implementation_complete.

Scope: Local backend/web delivery: authenticated event hints, durable message synchronization, mutual opt-in presence/typing/read receipts, privacy/authority and bounded resources. Calls, voice/media, push, native parity and multi-instance production operation remain separate.

- [x] Authenticated streams reject anonymous, invalid, service and privacy-only sessions and URL tokens
- [x] Event frames expose no message bodies, account/thread identifiers, drafts or outsider broadcasts
- [x] Notifications follow committed writes and duplicate sends keep their existing durable receipt
- [x] Stream reconnection, visibility handling and history cursors recover saved messages after restart
- [x] Presence/typing/receipt choices default off, require mutual opt-in and use current versions
- [x] Men cannot use messages or typing to bypass the initiating woman first
- [x] Live signals require current identity, accepted consent and no pause/block; history send metadata checks peer availability
- [x] Boolean-only ephemeral typing, bounded TTL/throttling and no residual private duration
- [x] Recently validated connected inbox presence, no last-seen history and multi-session cleanup
- [x] Monotonic optional receipts and viewport/focus-aware web acknowledgements
- [x] Unchanged read acknowledgements do not trigger a repeating sync loop
- [x] Token deadline and periodic current-session validation close stale/revoked streams
- [x] Auth outage closes streams and rejects new subscriptions/activity
- [x] Per-account/global connection caps, socket teardown and explicit disposal release resources
- [x] Slow-reader hint coalescing and bounded buffer behavior
- [x] Own settings export, erasure cleanup and SQL resurrection guards
- [x] Actual streaming through local web/gateway plus inspected nginx buffering/timeout configuration
- [x] Two fictional web inboxes verify live reply, online/typing/read sharing, opt-out and immediate block refresh
- [x] 390px no-overflow conversation layout, readable receipt contrast, reduced motion and lazy inbox bundle
- [x] 80 full regression tests, focused privacy checks, production build and refreshed normal app with five workers

[Acceptance details](../docs/REALTIME-MESSAGING.md). Next module: consent-based-voice-and-video-calls.

## Consent-based foreground web voice and video calls

20/20 checks passed (100% of defined module acceptance). Status: implementation_complete_activation_pending.

Scope: Local backend/web code, actual direct browser media with synthetic devices, consent/session/safety/privacy controls and separate TURN configuration. Real relay/NAT/physical-device and production activation remain pending; Android is deferred.

- [x] Default-off and explicit HTTPS/live or loopback-test activation boundaries
- [x] Verified initiating woman invites only after mutual acceptance and first text
- [x] Both parties consent to the versioned notice and fixed voice/video kind
- [x] Either participant can require relay; direct mode requires both choices
- [x] Participant ownership, device binding and service/privacy-only exclusion
- [x] Busy locks, cooldown and hourly invitation limits
- [x] Versioned acceptance and immutable idempotent invitations/signals
- [x] Bounded audio/video-only descriptions, relay candidate policy and no renegotiation
- [x] Application carries signaling only; separate-host short-lived relay credential code
- [x] Current identity, bound-session revocation and auth outage stop signaling
- [x] A delayed signaling request cannot complete after a block
- [x] Ring expiry, client loss and service restart end calls and release locks
- [x] Voice never requests camera; bounded video requests and track disposal
- [x] Two browsers receive generated audio/video over actual direct WebRTC
- [x] Mute, camera-off/on, hang-up and working local preview
- [x] End-and-block closes both clients and permanently disables the connection
- [x] Own call-history export excludes signaling, relay credentials and session/retry hashes
- [x] Erasure ends calls, clears locks/references and fences erased identities
- [x] 325px/390px CSS layouts without horizontal overflow, scrolling dialog and lazy bundle
- [x] 93 full regression tests, production build, refreshed normal off-state and isolated secrets

[Acceptance details](../docs/CONSENT-BASED-CALLS.md). Next module: private-voice-messages.

## Private reviewed voice messages

20/20 checks passed (100% of defined module acceptance). Status: implementation_complete.

Scope: Local backend/web recording, recipient opt-in, bounded real encoding, separate-key encrypted files, manual pre-sharing review, explicit publication, protected playback, withdrawal, export and erasure. Native delivery, automatic moderation and scaled production operation remain separate.

- [x] Text compatibility and normal sequenced voice-message history
- [x] Default-off versioned recipient opt-in before submission, sending and recipient playback
- [x] Verified mutually accepted women-first messaging and pause controls
- [x] Explicit per-upload review/sharing consent with versioned notice
- [x] Microphone-only capture, secure-context/support checks, denial and track disposal
- [x] Actual bounded single-track audio encoding, duration/size checks and clean metadata
- [x] Single processing slot, tool/protocol limits and temporary work cleanup
- [x] Separate-key authenticated chunk encryption and playback integrity checks
- [x] MFA/role/version/self-review safeguards and audited private audio opening
- [x] Recipient sees nothing before approval and explicit idempotent owner Send
- [x] Participant-only bearer-authenticated audio through both proxies, without caching or public URLs
- [x] Opt-out, identity loss, slow-upload block race and auth outage fail closed
- [x] Owner/staff withdrawal deletes payloads and clears playback
- [x] Input, pending, hourly/daily and encrypted storage budgets
- [x] Own files/preferences export without other authored audio, staff notes or source hashes
- [x] Account erasure cleans voice tables and guards against resurrection
- [x] Seven-day unsent expiry and explicit shared-clip retention
- [x] Actual synthetic browser MediaRecorder, private review, explicit send and decoded playback to completion
- [x] 390px no-overflow phone layout, reduced motion and lazy voice UI chunk
- [x] 104 full regression tests, production build, preserved keys and normal pilot refresh

[Acceptance details](../docs/PRIVATE-VOICE-MESSAGES.md). Next module: private-conversation-photo-attachments.

## Private reviewed conversation photos

20/20 checks passed (100% of defined module acceptance). Status: implementation_complete.

Scope: Local backend/web opt-in photo attachments with actual normalization, separate-key encrypted original/optimized files, manual pre-sharing review, explicit publication, private viewing, withdrawal, 90-day original expiry, exports and erasure. Native delivery, extra formats and production operation remain separate.

- [x] Independent default-off versioned recipient photo permission
- [x] Verified accepted women-first sending and pause controls
- [x] Explicit per-upload versioned review/sharing notice
- [x] Actual format/signature, still-image, pixel and size validation
- [x] Actual bounded optimized WebP with source EXIF removed
- [x] Separate-key AES-GCM bound to photo owner, variant and chunk
- [x] Pending and approved photos are private until explicit owner Send
- [x] MFA/role/version/self-review and audited viewed-image controls
- [x] Idempotent sequenced publication, unread state and generic notification
- [x] Participant-only optimized content through both protected proxies
- [x] No automatic image fetch or ordinary original viewing endpoint
- [x] Opt-out, identity loss, authority outage and slow-body block race fail closed
- [x] Owner and staff withdrawal delete both variants and close viewing
- [x] Original deadline starts at first sharing and cannot extend on retries
- [x] 90-day original cleanup retains sent optimized copies; unshared expiry cleans both
- [x] Own direct/asynchronous file exports exclude peer files and staff notes
- [x] Erasure cleans all photo tables and guards against resurrection
- [x] Input, upload, pending, rate and encrypted storage budgets
- [x] Actual decoded private browser viewing at 390px and reduced-motion UI
- [x] 111 full tests, production build, normal preview and preserved keys

[Acceptance details](../docs/PRIVATE-CONVERSATION-PHOTOS.md). Next module: notification-preferences-and-delivery-outbox.

## Notification choices and durable delivery outbox

20/20 checks passed (100% of defined module acceptance). Status: implementation_complete_activation_pending.

Scope: Backend/web category choices, social bell mutes, IANA quiet hours, transactional bounded jobs, separate-key generic local email previews, retry recovery, exports/erasure and MFA staff operations. Live provider activation, push/SMS, emergency dispatch and native parity remain separate.

- [x] Account-owned choices default optional email off and reject scoped/other-owner access
- [x] Social bell mutes retain history; category filters and category-scoped read-all work
- [x] Versioned explicit category consent, stale-write conflicts and current notice checks
- [x] Transactional new-event outbox with no retroactive sends
- [x] Fixed generic external content contains no names, message/case bodies or media
- [x] Fresh account, identity, relationship, pause and block checks fail closed
- [x] Recognized IANA quiet hours including overnight and daylight-saving cases
- [x] Auth-only confirmed email resolution and blocked-address recovery
- [x] Separate-key account/job-bound encryption and owner-only local previews
- [x] Hashed expiring leases, interrupted-worker recovery and terminal receipts
- [x] Bounded exponential retries and fixed-endpoint provider error classification tested with mocks
- [x] Immutable encrypted provider payload and stable idempotency key across retries
- [x] Quiet hours and account-authority outages defer without spending attempts
- [x] Opt-out, read acknowledgements, blocks and member cancellation suppress pending sends
- [x] Role/MFA-protected queue, sanitized status and note-required audited recovery
- [x] Queue/rate/grouping limits, 20-hour window and 30-day job/receipt retention
- [x] Own consent/history and local previews export without leases, addresses or provider secrets
- [x] Account erasure removes notification tables and fences resurrection
- [x] Actual 360px/390px browser settings, preview, muted counts and staff recovery QA
- [x] 121 full regression tests, production build, nine healthy services, six workers and preserved keys

[Acceptance details](../docs/NOTIFICATION-DELIVERY.md). Next module: date-plans-and-trusted-contact-check-ins.

## Date plans and trusted-contact check-ins

16/16 checks passed (100% of defined module acceptance). Status: implementation_complete.

Scope: Private web date plans, one-time trusted-contact enrollment, optional venue sharing, bounded check-in deadlines, local overdue notices, revocation and account data lifecycle.

- [x] Current member session and participant authorization on the web and service paths
- [x] Current notice and explicit consent for contact enrollment and plan sharing
- [x] Hashed single-use codes, expiry, replacement and concurrent redemption
- [x] Private plans and selected-contact sharing with independent venue opt-in
- [x] Bounded schedules, meet-time check-in gate and displayed time zone
- [x] Plan UUID replay and repeat check-in do not duplicate actions
- [x] Authenticated encryption of plan text and contact labels
- [x] Stop sharing, either-party contact removal and block revocation
- [x] Current account availability limits plan visibility
- [x] Restart-safe overdue detection with one generic inbox notice per eligible participant
- [x] Completed and expired plan details become inaccessible and are cleared
- [x] Owner-scoped exports omit received details and code credentials
- [x] Account erasure clears date records and disconnects surviving plans
- [x] Two-account mobile browser pairing, overdue notice and completion
- [x] Per-account plan and contact limits, bounded worker batches and status retention
- [x] 124 regression tests, production build and healthy local preview with preserved keys

[Acceptance details](../docs/DATE-SAFETY.md). Next module: fraud-risk-review-and-abuse-signals.

## Fraud risk review and abuse signals

14/14 checks passed (100% of defined module acceptance). Status: implementation_complete.

Scope: Report-driven fraud signals, distinct reporter counts, live duplicate-document conflicts and an authenticated staff review queue with audit history, moderation handoff and erasure integration.

- [x] Existing fraud-related reports and the new romance scam reason enter review
- [x] Repeat report context counts distinct members and excludes dismissed and stale reports
- [x] A live duplicate-document rejection from the fictional provider enters review
- [x] Test-mode and redacting identity records are excluded
- [x] Global Admin, Admin and Security role with authenticator MFA is required
- [x] Staff cannot review signals involving themselves as reporter or subject
- [x] Queue payloads omit report text, reporter identity and sensitive provider fields
- [x] An explicit evidence action exposes only authorized report text and records an audit event
- [x] Filtered queues page through signals without duplicating records
- [x] Review updates reject stale source versions and concurrent overwrites
- [x] Status and note commit together with readable review history
- [x] Escalation leaves enforcement to moderation and links the original report
- [x] Account erasure removes dispositions and scrubs affected audit details
- [x] 125 regression tests, production build, mobile browser QA and healthy local preview

[Acceptance details](../docs/FRAUD-REVIEW.md). Next module: trusted-device-and-session-controls.

## Remembered browsers and session controls

11/11 checks passed (100% of defined module acceptance). Status: implementation_complete.

Scope: Opt-in browser recognition, account security activity and linked-session revocation for the web pilot.

- [x] Browser enrollment requires the current password, explicit consent and a fresh authenticator code
- [x] Browser markers belong to a single account and never authorize a sign-in on their own
- [x] A hashed browser marker uses a restricted secure cookie through the web proxy
- [x] Recognition survives an auth restart and normal sign-in still requires MFA
- [x] Recognized and unrecognized sign-ins appear in private security activity
- [x] Expired and credential-invalidated markers no longer recognize a browser
- [x] Forgetting a browser revokes its linked sessions and preserves unrelated sessions
- [x] Personal exports include owned browser metadata and preserve pre-upgrade snapshot compatibility
- [x] Account erasure clears remembered browsers and blocks recreation for erased accounts
- [x] Mobile browser enrollment and current-session sign-out were verified
- [x] The production build, 126 regression tests and regular preview checks passed

[Acceptance details](../docs/TRUSTED-BROWSERS.md). Next module: location-consent-and-privacy-controls.

## Location consent and privacy controls

9/9 checks passed (100% of defined module acceptance). Status: complete.

Scope: One-time optional browser location preview, private approximate-area storage, consent evidence, removal, expiry and account erasure.

- [x] The member initiates a one-time preview through a default-off consent control
- [x] Browser rounding handles coordinate boundaries and the API rejects raw coordinates and invalid cells
- [x] A save requires explicit consent and the current notice; access is scoped to the signed-in member
- [x] The single saved area is encrypted and private responses prohibit caching
- [x] Removing the saved area invalidates stale previews and privacy-only sessions can still remove it
- [x] Expired areas disappear immediately from reads and cleanup clears expired ciphertext
- [x] Exports retain consent metadata without grid cells and account erasure clears the record and prevents recreation
- [x] Mobile viewport shows the location notice and a consent-gated preview action
- [x] The production web build and 128 regression tests pass

[Acceptance details](../docs/LOCATION-PRIVACY.md). Next module: location-mismatch-and-network-risk-review.

## Location mismatch and network risk review

1/1 checks passed (100% of defined module acceptance). Status: complete.

Scope: Only trusted, opted-in signals reach the scoped staff queue and expire with the saved area.

- [x] Only trusted, opted-in signals reach the scoped staff queue and expire with the saved area

[Acceptance details](../docs/NETWORK-RISK.md). Next module: private-support-conversations.

## Private support conversations

1/1 checks passed (100% of defined module acceptance). Status: complete.

Scope: Member and staff follow-ups are private, versioned, pageable, and included in account lifecycle.

- [x] Member and staff follow-ups are private, versioned, pageable, and included in account lifecycle

[Acceptance details](../docs/SUPPORT-THREADS.md). Next module: conversation-organization.

## Inbox favorites and archive

1/1 checks passed (100% of defined module acceptance). Status: complete.

Scope: Private favorites, archives and unread filters work and new incoming messages restore archived threads.

- [x] Private favorites, archives and unread filters work and new incoming messages restore archived threads

[Acceptance details](../docs/CONVERSATION-ORGANIZATION.md). Next module: preview-service-worker-health.

## Preview service and worker health

1/1 checks passed (100% of defined module acceptance). Status: complete.

Scope: The diagnostic confirms loopback service identity and worker freshness and reports failures.

- [x] The diagnostic confirms loopback service identity and worker freshness and reports failures

[Acceptance details](../docs/PREVIEW-HEALTH.md). Next module: paid-discovery-saved-searches.

## Paid discovery saved searches

1/1 checks passed (100% of defined module acceptance). Status: complete.

Scope: Current paid entitlement, search ownership, eight-search limit, retries and plan expiry are enforced.

- [x] Current paid entitlement, search ownership, eight-search limit, retries and plan expiry are enforced

[Acceptance details](../docs/SAVED-SEARCHES.md). Next module: support-queue-search.

## Support queue search and pagination

1/1 checks passed (100% of defined module acceptance). Status: complete.

Scope: Scoped private searches paginate ticket summaries and retain legacy endpoints.

- [x] Scoped private searches paginate ticket summaries and retain legacy endpoints

[Acceptance details](../docs/SUPPORT-THREADS.md). Next module: discovery-quota-and-pagination.

## Discovery quota and pagination

1/1 checks passed (100% of defined module acceptance). Status: complete.

Scope: Discovery advances through filtered batches, preserves skipped candidates and uses one UTC quota window.

- [x] Discovery advances through filtered batches, preserves skipped candidates and uses one UTC quota window

[Acceptance details](../docs/DISCOVERY-CONTROLS.md). Next module: saved-member-profiles.

## Saved member profiles

1/1 checks passed (100% of defined module acceptance). Status: complete.

Scope: The shortlist requires a prior discovery and filters current visibility, blocks and verification.

- [x] The shortlist requires a prior discovery and filters current visibility, blocks and verification

[Acceptance details](../docs/DISCOVERY-CONTROLS.md). Next module: partner-listing-review.

## Partner listing review

1/1 checks passed (100% of defined module acceptance). Status: complete.

Scope: An independent authorized reviewer can request changes or approve a versioned draft before owner publication.

- [x] An independent authorized reviewer can request changes or approve a versioned draft before owner publication

[Acceptance details](../docs/PARTNER-LISTING-REVIEW.md). Next module: partner-reservation-inventory.

## Reservation management

1/1 checks passed (100% of defined module acceptance). Status: complete.

Scope: Explicitly opened slots support server-checked price, confirmation, retries, ownership and cancellation.

- [x] Explicitly opened slots support server-checked price, confirmation, retries, ownership and cancellation

[Acceptance details](../docs/RESERVATION-INVENTORY.md). Next module: support-knowledge-base.

## Support knowledge base

1/1 checks passed (100% of defined module acceptance). Status: complete.

Scope: Help search finds an article and prefills the support form without submitting it.

- [x] Help search finds an article and prefills the support form without submitting it

[Acceptance details](../docs/MEMBER-WORKFLOWS.md). Next module: member-notification-inbox-controls.

## Member notification inbox controls

1/1 checks passed (100% of defined module acceptance). Status: complete.

Scope: Category unread totals, unread-only filter and scoped read-through preserve other categories.

- [x] Category unread totals, unread-only filter and scoped read-through preserve other categories

[Acceptance details](../docs/MEMBER-WORKFLOWS.md). Next module: referral-reward-history.

## Referral reward history

1/1 checks passed (100% of defined module acceptance). Status: complete.

Scope: Invitation and credit history are private and the 80% qualification threshold still awards once.

- [x] Invitation and credit history are private and the 80% qualification threshold still awards once

[Acceptance details](../docs/MEMBER-WORKFLOWS.md). Next module: venue-recommendations-for-dates.

## Venue recommendations for dates

1/1 checks passed (100% of defined module acceptance). Status: complete.

Scope: The date-plan screen shows a partner venue search that uses published listings and public availability.

- [x] The date-plan screen shows a partner venue search that uses published listings and public availability

[Acceptance details](../docs/MEMBER-WORKFLOWS.md). Next module: shared-compatibility-report.

## Compatibility report

1/1 checks passed (100% of defined module acceptance). Status: complete.

Scope: An accepted verified connection can compare only shared answers, with no sensitive fields or score.

- [x] An accepted verified connection can compare only shared answers, with no sensitive fields or score

[Acceptance details](../docs/MEMBER-WORKFLOWS.md). Next module: partner-relationship-events.

## Relationship events pilot

1/1 checks passed (100% of defined module acceptance). Status: complete.

Scope: Published partner events enforce private registration, current verification, capacity and cancellation.

- [x] Published partner events enforce private registration, current verification, capacity and cancellation

[Acceptance details](../docs/MEMBER-WORKFLOWS.md). Next module: sqlite-restore-drill.

## Restore drill

1/1 checks passed (100% of defined module acceptance). Status: complete.

Scope: Seven fictional stores restore into scratch files and pass integrity and expected-schema checks.

- [x] Seven fictional stores restore into scratch files and pass integrity and expected-schema checks

[Acceptance details](../docs/RESTORE-DRILL.md). Next module: international-readiness-checks.

## International readiness checks

1/1 checks passed (100% of defined module acceptance). Status: complete.

Scope: Supported locale direction, English fallback, USD quotes and invalid local-rate fallback pass.

- [x] Supported locale direction, English fallback, USD quotes and invalid local-rate fallback pass

[Acceptance details](../docs/INTERNATIONAL-READINESS.md). Next module: web-release-checks.

## Web release checks

1/1 checks passed (100% of defined module acceptance). Status: complete.

Scope: The production build, runtime health, security headers and mobile browser walkthrough pass.

- [x] The production build, runtime health, security headers and mobile browser walkthrough pass

[Acceptance details](../docs/WEB-RELEASE-CHECKS.md). Next module: android-release-candidate.

## Android preview candidate

3/3 checks passed (100% of defined module acceptance). Status: complete.

Scope: Native inbox organization and partner listing labels, preview APK compilation, release lint, manifest and signature checks, and API 37 emulator launch.

- [x] Native inbox supports Inbox, Favorites, Unread and Archive using the shared account API
- [x] ARM64 and x86_64 release APK, native TypeScript, security policy tests and release lint passed
- [x] The signed preview installed and launched on the API 37 x86_64 emulator

[Acceptance details](../docs/ANDROID-APP.md). Next module: production-provider-configuration-preflight.

## Production provider configuration preflight

4/4 checks passed (100% of defined module acceptance). Status: complete.

Scope: Read-only checks for the seven provider configurations, fixtures for Compose wiring, a credential-redacting CLI and a staging activation runbook. Provider activation and production-host verification remain separate.

- [x] Checks all seven integrations and distinguishes off, test-only, incomplete and configured states
- [x] Flags missing credentials, invalid country scopes, placeholder hosts, reused email keys and incomplete TURN confirmation
- [x] A resolved Compose fixture catches mis-scoped credentials and missing or misconfigured account mail workers
- [x] CLI tests confirm output redaction and environment file precedence, and the runbook records separate staging checks

[Acceptance details](../docs/PROVIDER-PREFLIGHT.md). Next module: daily-member-payment-and-reward-controls.

## Daily member payment, referral and profile controls

5/5 checks passed (100% of defined module acceptance). Status: complete.

Scope: Local web and backend verification. Live merchant activation, economic referral credit redemption and final Android validation remain separate.

- [x] Quotes report availability by country and provider, work once and preserve identical retries and MFA protection
- [x] Only the owner can page and retrieve confirmed records, including through restricted privacy access. Review holds are shown.
- [x] Referral attribution and the one-time 80% reward recover across a restart with no invitee action
- [x] Only the authenticated owner gets count data, with muted social categories and acknowledgements respected
- [x] Phone-width browser check confirmed shortcut focus and the preview of a shared field without showing private fields

[Acceptance details](../docs/DAILY-MEMBER-PRIORITIES.md). Next module: verified-member-first-connection-journey.

## Verified member journey to the first message

4/4 checks passed (100% of defined module acceptance). Status: complete.

Scope: Local responsive web flow and server-side authorization. Real identity activation, production abuse validation and native release remain separate.

- [x] Discovery separates members from samples, confirms interest and reflects the saved request status
- [x] Only the recipient can accept, an exact retry does not notify twice, and a stranger cannot open the connection
- [x] The initiating woman starts; the recipient can reply after her first message. The behavior passed a 390 CSS px browser walkthrough with fictional accounts.
- [x] Connection cards show names only for available verified peers and a block removes access.

[Acceptance details](../docs/CONNECTION-JOURNEYS.md). Next module: messaging-and-call-reliability.

## Messaging and call reliability

4/4 checks passed (100% of defined module acceptance). Status: complete.

Scope: Local web and backend controls for uncertain sends, reconnect, call authorization and blocking. Physical-network and live TURN testing remain separate.

- [x] The sender can reconcile a saved message after a lost acknowledgement and retry without duplication
- [x] Only participants receive the closure hint, and browser QA confirmed the remote call and composer close after a block
- [x] Temporary call loss pauses media and preserves mute choices. Denial and timeout stop all tracks.
- [x] Late call heartbeats cannot revive an expired call, and text uploads cannot finish after sign-out or blocking

[Acceptance details](../docs/DAILY-MEMBER-PRIORITIES.md). Next module: account-session-and-recovery-reliability.

## Account session and recovery reliability

4/4 checks passed (100% of defined module acceptance). Status: complete.

Scope: Local web and backend behavior for password attempts, session expiration, sign-out and interrupted recovery.

- [x] Known and unknown addresses share persistent, case-normalized cooldowns with progressive delays and reset on successful sign-in
- [x] A lost sign-out response can be retried with one recorded revocation and no further account access
- [x] A concurrent or repeated password reset confirms the same result without a second MFA code or new session
- [x] Web sign-in, server-confirmed sign-out and local recovery messages work with a fictional account, using server deadlines for active sessions and MFA challenges

[Acceptance details](../docs/ACCOUNT-SECURITY.md). Next module: notification-delivery-reliability.

## Notification delivery reliability

4/4 checks passed (100% of defined module acceptance). Status: complete.

Scope: Local queue and broker recovery after interrupted handoffs, permission deferrals and simulated provider errors.

- [x] Interrupted workers recover saved receipts without resending, including final attempts after expiry or read
- [x] Quiet hours and temporary failures at the final permission check defer without spending send attempts
- [x] A provider retry delay survives restart and retries use the original payload and request key
- [x] History preserves uncertainty when an earlier provider handoff cannot be confirmed before delivery stops

[Acceptance details](../docs/NOTIFICATION-DELIVERY.md). Next module: billing-reconciliation-for-staff.

## Billing reconciliation for staff

4/4 checks passed (100% of defined module acceptance). Status: complete.

Scope: Local staff order lookup, financial holds, payment history and audited payment exports.

- [x] Current billing staff can find held orders independently of worker jobs and filter live or test by provider
- [x] Exact checkout lookup exposes recent verified payments and audit events while withholding account and provider customer data
- [x] Admins must use their current password and a fresh authenticator code for a date-bounded payment CSV
- [x] At phone width an admin can find a fictional held order and prepare the matching CSV

[Acceptance details](../docs/PAYMENTS-AND-BILLING.md). Next module: referral-reward-fraud-and-reversal.

## Referral reward fraud review and reversal

4/4 checks passed (100% of defined module acceptance). Status: complete.

Scope: Local staff review of referral rewards, reward holds and audited reversal of pilot credits.

- [x] Held referrals cannot earn and release checks the current 80% threshold
- [x] An admin can reverse a held award once with fresh MFA and the original award remains
- [x] Legacy awards and cursors survive migration, exports omit staff details and erasure preserves the other account balance
- [x] Staff can find a reward and complete a reversal at phone width, and members can see their reward status and credit debit

[Acceptance details](../docs/PROFILES-AND-REFERRALS.md). Next module: private-profile-voice-introductions.

## Private profile voice introductions and photo rules

4/4 checks passed (100% of defined module acceptance). Status: complete.

Scope: Local web and API voice introductions and three-to-ten-photo shared profile galleries.

- [x] One bounded audio introduction per profile with actual encoding, private storage and temporary source cleanup
- [x] Staff approval stays private until owner sharing, with current verification and block checks on playback
- [x] Phone-width owner playback loads a compressed clip without autoplay or overflow
- [x] Photos remain private below three approved, owner-shared selections and new uploads stop at ten

[Acceptance details](../docs/PROFILE-VOICE-INTRODUCTIONS.md). Next module: core-member-release-staging.
