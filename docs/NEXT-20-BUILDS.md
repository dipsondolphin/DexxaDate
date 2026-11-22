# DexxaDate build queue

The next 20 build milestones follow the platform checklist. Independent milestones can run in parallel. The Android release is last in this batch and follows the major backend and web work. Build acceptance and full platform readiness are tracked in the [module status](MODULE-STATUS.md) and [completion audit](COMPLETION-AUDIT.md).

| # | Build | Acceptance scope | State |
| --- | --- | --- | --- |
| 1 | Location mismatch and network risk review | Separate consent, trusted offline classification, review and expiry | Verified locally |
| 2 | Private support conversations | Threaded replies, staff authorization, private history and lifecycle | Verified locally |
| 3 | Inbox favorites and archive | Private preferences, unread filters and automatic return on incoming messages | Verified locally |
| 4 | Preview service and worker health | Bounded loopback checks, worker heartbeat freshness and machine-readable failure | Verified locally |
| 5 | Paid discovery saved searches | Plus entitlement, private filters, reuse, expiry and erasure | Verified locally |
| 6 | Support queue search and pagination | Scoped filters, bounded pages and legacy endpoint compatibility | Verified locally |
| 7 | Discovery quota and pagination | Stable navigation through filtered profiles and UTC quota boundaries | Verified locally |
| 8 | Saved member profiles | Private shortlist with current visibility, verification and block checks | Verified locally |
| 9 | Partner listing review | Scoped review, versioned decisions, feedback and audit | Verified locally |
| 10 | Reservation management | Partner availability, confirmed inventory and cancellation handling | Verified locally |
| 11 | Support knowledge base | Searchable member help, localized fallback and contact handoff | Verified locally |
| 12 | Member notification inbox controls | Category filtering, durable acknowledgement and mobile layout | Verified locally |
| 13 | Referral reward history | Private pagination, qualification status and ledger reconciliation | Verified locally |
| 14 | Venue recommendations for dates | Current inventory and clear venue details alongside private date plans | Verified locally |
| 15 | Compatibility report | Explainable opt-in signals from member-shared answers | Verified locally |
| 16 | Relationship events pilot | Venue-backed event listings, capacity and private registrations | Verified locally |
| 17 | Restore drill | Isolated backup verification, restore checks and operations guide | Verified locally |
| 18 | International readiness checks | Language fallback, RTL, regional formatting and local-price freshness | Verified locally |
| 19 | Web release readiness | Runtime security, performance and release evidence | Verified locally |
| 20 | Android release candidate | Performance, animations, advanced security and verified device build | APK built and emulator launch verified |
