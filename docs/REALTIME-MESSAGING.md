# Real-time messaging and presence

Updated 6 November 2026. Local backend/web implementation complete. This module adds live inbox updates, optional presence, typing and read receipts to the existing private text-message system. The separately delivered [foreground call module](CONSENT-BASED-CALLS.md) is implementation-complete with relay activation pending. Attachments, voice notes, native parity and production-scale delivery remain separate work.

## Delivered behavior

An authenticated server-sent event stream tells an open web inbox when to synchronize. Its frames contain only empty `ready`/`sync` events and heartbeat comments: no message body, member/conversation identifier, token, draft, profile or notification count. The client fetches actual information through the existing authenticated APIs, with current participant, block and account checks.

Sends still commit to durable SQLite history before notifying both participants. A duplicated send does not create another message or repeated notification. Read acknowledgements notify only when the marker advances, preventing a read → sync → read loop. Connection acceptance, closure, blocking and relationship progression also trigger updates. Lost events do not lose messages: reconnecting re-fetches saved history and cursor-based updates. Large catch-up batches retain the existing pagination controls.

The web inbox uses authenticated `fetch` streaming, so session tokens remain in Authorization headers and memory. `/events` accepts no URL parameters. Anonymous, expired, revoked, scoped service and privacy-only sessions cannot use it. The server revalidates an open session every ten seconds and closes the stream on validation failure. Each stream also ends at token expiry or after 55 seconds, whichever is sooner. The client reconnects with capped exponential backoff and jitter. This is not a guaranteed instantaneous revocation channel; private data fetches and writes continue to require current authority independently.

Hidden documents close the live stream. Returning to the inbox resynchronizes it. A visible inbox retains a 30-second safety refresh for its list and open history. Stream hints are coalesced while work is in flight. No SSE event history or global activity counter is exposed to the browser.

The client also reconnects when the browser returns online and restarts a silent stream after 16 seconds. If a message may have reached the server but the acknowledgement was lost, the inbox keeps its draft and stable retry ID. An identical retry cannot duplicate it. On catch-up, the sender's own history includes that ID so the inbox can confirm delivery without a second send. The other member never receives that ID. Drafts and pending retry IDs are kept in the open inbox only.

## Optional activity sharing

All three choices start off and are versioned, account-owned preferences:

| Choice | What another member may see |
| --- | --- |
| Online status | Online now while the member has a recently validated, connected inbox |
| Typing | A short-lived typing indicator, without any draft text |
| Read receipts | A shared read-through marker for this conversation |

Each requires both participants to opt in. Live signals additionally require an accepted, unblocked, unpaused connection and current verified availability for both members. The initiating woman alone may send a typing signal before the first message; men cannot use typing to bypass first-message restrictions. Settings do not authorize contact or change identity requirements.

Typing accepts only an `active` boolean. Activity expires after eight seconds, active updates are throttled to once per four seconds per member/thread, and the web client stops typing after a short idle interval or blur. Drafts and typing histories are not persisted. Opting out removes the typing flag and its residual duration from responses. There is no last-seen timestamp. Presence is limited to the open inbox, rather than tracking activity across the whole app.

The client sends a read-through acknowledgement only for message elements intersecting the conversation log and browser viewport while the page is visible and focused. Scrolling, focus and viewport changes re-check visibility. A marker remains monotonic; it is a UI acknowledgement through a displayed message, not proof that a human understood every preceding message. Unread counts are refreshed from the server rather than blindly cleared. Sharing receipts remains separately optional. If either participant switches sharing off, counterpart online/typing/read indicators disappear after synchronization.

Blocked or closed conversations lose displayed history, drafts, previews and live signals when the client re-fetches the protected APIs. Content already seen cannot be retracted from another person's memory or screenshots. Paused conversations retain permitted history while new communication/live activity is stopped. Historical-message responses now obtain current peer availability for send permissions, preventing stale metadata from reopening the composer after identity/restriction changes.

A participant-only `closed-thread` hint carries the connection ID and no message content. Connected clients clear the thread and composer on receipt, reject in-flight results for that selection and tear down any call on it. An offline client catches up against the protected endpoints on reconnect. The server rejects new contact as soon as the block commits. Text sends also revalidate the sender after the request body is received, so a held upload cannot complete after sign-out.

## API and data

| Method | Route | Behavior |
| --- | --- | --- |
| GET | `/api/relationships/events` | Private, no-store, bounded event stream |
| GET | `/api/relationships/live-settings` | Own activity-sharing choices and version |
| PUT | `/api/relationships/live-settings` | Explicit booleans `presence`, `typing`, `readReceipts` plus current `version` |
| GET | `/api/relationships/connections/:id/live` | Authorized online/typing flags and optional peer read marker |
| POST | `/api/relationships/connections/:id/typing` | Ephemeral `{active: boolean}` only |

Message/history/read/report/block/progression endpoints retain their existing rules. A version conflict returns 409; unauthorized thread access and unavailable interactions are denied. Public service identities are still rejected by the gateway.

`live_preferences` stores only the three booleans and a version, keyed to the owning account. Its explicit projection is included in both personal-export workflows. Account erasure deletes it, stops account streams and clears ephemeral activity; resurrection fences also cover this table. No online timestamps, typing bodies or activity history are added to durable storage. Existing message bodies remain server-stored plaintext; this work does not introduce end-to-end encryption or production database encryption.

## Resource and deployment limits

- Maximum 128 event streams in a relationship-service process and three per account.
- Maximum 2,048 ephemeral typing entries, with expiry pruning.
- A 1 KiB stream high-water mark and coalesced hints bound slow-consumer buffering; heartbeats are small and stream lifetimes are capped.
- Account-scoped rate buckets apply to live settings, stream and live/typing routes. Existing limits remain on message/history requests.
- Gateway and local web proxy stream SSE without JSON buffering, cancel abandoned reads and allow the bounded stream lifetime.
- The nginx configuration has an exact event-route location with HTTP/1.1, response buffering/cache disabled and an appropriate timeout. Review equivalent settings at any external reverse proxy/CDN/WAF.

There are no new packages, provider credentials, workers or public ports. The inbox and its styles are loaded in a separate chunk: the final main JavaScript bundle is about 468 kB before gzip, and the inbox chunk about 18 kB. This is bundle evidence, not a physical-device performance benchmark.

The event hub is intentionally process-local. Do not claim multi-instance delivery: Redis/shared publication, shared rate limits, capacity planning, load/failover testing, TLS deployment and operational monitoring remain production infrastructure work. The bounded SSE layer handles signaling hints, not call media. Voice/video calls will use a separate consent-based WebRTC module, with TURN separate from the small application server.

Protocol/configuration references: [MDN server-sent events](https://developer.mozilla.org/en-US/docs/Web/API/Server-sent_events/Using_server-sent_events), [Node streams](https://nodejs.org/docs/latest-v24.x/api/stream.html), [nginx proxy buffering](https://nginx.org/en/docs/http/ngx_http_proxy_module.html#proxy_buffering). Docker/nginx execution was unavailable on this Windows host; its configuration was inspected, not container-tested.

## Validation

The complete backend regression suite passes **80 tests**, including nine real-time tests. Additional focused checks cover privacy-only exclusion and the updated catalogue. TypeScript and the production web/offline build pass.

Coverage includes authenticated frames through both proxies; no private event contents or outsider broadcasts; women-first messages/typing; mutual opt-in; version conflicts; ephemeral expiry and privacy-safe durations; read-marker loop prevention; connection/global capacity and released slots; bounded slow readers; token deadlines; server restart/history recovery; blocking, pausing and identity expiry; session revocation; auth outage; exports; and live-preference erasure/fences. Stream teardown also disposes resources before database shutdown, and an in-flight validator cannot touch a closed stream after cleanup.

Browser QA used two fictional members in an isolated temporary database with test-only identity attestations. A reply appeared in the other inbox without refresh. Both-member opt-in produced online status, typing and a read receipt; opting out removed those indicators. Blocking cleared the other open inbox's history/draft and disabled sending. No production verification bypass or real provider activation was added. The fixture was stopped and its checked temporary directory removed afterward.

Phone QA used 390 × 844 and confirmed document width equals viewport width, with no horizontal overflow. Contrast, reduced-motion styling, fixed conversation controls and the privacy form were checked. Existing native Android work was neither changed nor rebuilt.

- [Phone: live typing, presence and receipts](realtime-typing-mobile.jpg)
- [Phone: optional sharing switched off](realtime-privacy-mobile.jpg)

The 20 defined local acceptance checks are recorded in [module status](MODULE-STATUS.md). The next module is consent-based voice/video calls. Push/SMS, voice notes, attachments, transcription, translation, thread search/archive, multi-instance delivery, operational scale and Android parity remain outside this module. AI remains inactive.
