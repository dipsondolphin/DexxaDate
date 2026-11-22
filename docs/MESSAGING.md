# Account messaging

## Implemented experience

Signed-in members can open Messages from the main navigation, My account sections, an accepted connection or a message notification. This opens the private account inbox. Signed-out sample conversations remain a separate local demonstration.

The inbox shows the latest 100 account connections, member display names, private message previews and own unread counts. Name lookup uses a service-scoped batch request; if profiles are unavailable, conversations keep working with generic member references. No profile biographies, sensitive details or private profile-sharing fields are copied into this lookup.

Only participants can access a conversation. Mutual acceptance is required before reading or writing messages. The initiating woman must send the first message; the man can reply after she begins. These checks run on the server, regardless of client controls. New connection creation still requires identity verification and women-to-men initiation. No public verification override was added.

Text history loads the latest 50 messages and supports older pages or incremental updates with immutable sequence cursors. Equal timestamps cannot reorder or omit messages. Client sends use an idempotency key scoped to the conversation and sender; repeating the same request returns the original message, while changing the text under the same key returns 409. Existing clients may still use the legacy message endpoint without a retry key, but should migrate.

The web inbox now uses authenticated server-sent event hints, with protected history fetching and a 30-second safety refresh while visible. Reconnection synchronizes durable history. Online status, typing and counterpart read receipts are optional mutual choices. The phone conversation panel retains its header, composer and safety controls with a back button. See [real-time behavior, privacy, limits and evidence](REALTIME-MESSAGING.md). Native Android parity remains deferred.

## Private voice messages

Voice clips now use recipient opt-in, microphone-only recording, real audio normalization, encrypted storage and manual review before the owner chooses Send. They participate in normal sequence/unread/notification behavior. Withdrawal removes playable data; existing read receipts do not prove listening. See [voice limits, authority, retention, APIs and evidence](PRIVATE-VOICE-MESSAGES.md). Native voice delivery remains deferred.

## Private conversation photos

Conversation photos now have independent recipient opt-in, manual review before owner-controlled Send and authenticated on-demand viewing. Originals expire 90 days after first sharing while optimized shared photos remain. Withdrawal, own-file exports and erasure are implemented. See [photo behavior, limits and evidence](PRIVATE-CONVERSATION-PHOTOS.md). Native photo delivery remains deferred.

## Read markers and notifications

Own unread counts use a monotonic per-account, per-conversation sequence marker. Acknowledgement must reference a real message in that conversation. An old tab cannot move the marker backward, and an older acknowledgement does not clear a newer arrival. The web client acknowledges through a displayed message intersecting its log and browser viewport while visible and focused; this is not proof that a person physically read each message. Counterparty receipts are shared only when both participants enable them. Unchanged acknowledgements do not generate further live events.

New messages create private generic in-app notices without message text. Reading a conversation acknowledges the applicable notices through the displayed sequence. Notification actions open the corresponding account conversation. Email, SMS and native push delivery of chat messages remain inactive.

## Safety and storage

Conversation safety can record a report, block the other participant or permanently close the connection. Closure/blocking deny new history, reads, writes and duplicate-send retries on the server. Closed/blocked conversations have no message preview or unread count in the inbox. Message notices are cleared on closure. Reports may still be filed by participants after closure. Removing a block never restores an old connection.

The client clears displayed history when a refresh discovers the connection is unavailable. Remote changes trigger a live synchronization; periodic refresh provides a fallback. This cannot erase content another person has already seen or captured. Session revocation is independently enforced by the auth authority on authenticated requests. Existing tests also cover a message upload that began before a block and attempts to finish afterward.

Text messages persist in the relationship service SQLite database as plaintext. The app does not claim end-to-end encryption, automated content moderation, media scanning or production readiness. No private conversation body is written into the generic notification or safety audit. Account-owned exports and reviewed erasure are implemented; protected backups, approved retention policy and production storage encryption remain outstanding.

## API

- GET /api/relationships/conversations: owner account ID and latest 100 connection summaries. Only accepted, unblocked conversations include previews/unread counts.
- GET /api/relationships/connections/:id/history: latest 50 messages, ascending within the returned page, plus nextBefore.
- GET history?before=SEQUENCE: older page.
- GET history?after=SEQUENCE: incremental page, with hasMoreAfter when another batch is available. before and after cannot be combined.
- POST /api/relationships/connections/:id/messages: text (up to 2000 JavaScript characters), optional clientId (8–80 letters, digits, underscores or hyphens). The web inbox always provides a UUID retry key.
- POST /api/relationships/connections/:id/read: through is a displayed sequence belonging to that conversation.
- Existing report/block/close endpoints retain their participant restrictions.

GET /messages remains a legacy bounded array endpoint; use /history for pagination. Message sequences are global, persistent counters used only as opaque ordering cursors, not participant authorization.

## Validation and remaining work

The latest full backend suite passes 111 tests. Messaging coverage includes paged history, retry deduplication, participant/identity authority, women-first messaging, read-marker races, block behavior and failure isolation. The [real-time module](REALTIME-MESSAGING.md) adds nine tests for live streaming, mutual privacy, deadlines, outages, capacity, expiry and cleanup, plus two-member phone/browser evidence.

Browser QA for the latest module used an isolated temporary database and test-only identity attestations. No public verification override was added. Identity, payments and calls remain off in the normal preview. [Foreground web calling](CONSENT-BASED-CALLS.md) now has locally validated consent/session/safety controls and actual direct synthetic browser media; external TURN activation and production validation remain pending.

Push/background incoming calls, extra attachment formats, transcription, live translation, external relay activation, automated moderation, encrypted storage/E2EE design, thread search/archive, list pagination, multi-instance delivery and production validation remain. Native Android work remains deferred until major backend/web coding is complete.
