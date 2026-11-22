# Private voice messages

Updated 6 November 2026. **20/20 scoped backend/web implementation checks passed.** This adds private recorded messages to account conversations. It is separate from live calls, which remain off pending TURN activation. AI and native Android work remain deferred.

## Delivered experience

Open Messages, select an accepted connection and expand Private voice messages. Each recipient must allow incoming voice for that connection; the choice starts off and uses versioned writes. The sender then confirms private staff review and sharing consent. Recording requests a microphone only after an explicit action; an existing WebM, Ogg, MP4/M4A or WAV recording can also be chosen.

Recording stops at approximately 29.5 seconds to leave encoder headroom. The sender can stop, preview locally, discard, or submit. Server checks require an accepted, unblocked, unpaused connection, current identity verification and recipient permission. Women can begin with an approved voice message; a man can reply only after she has begun the conversation. Voice consent never grants first-message permission.

New clips remain pending_review and are absent from the recipient's messages. With AI inactive, authorized staff manually review audio before it can be shared. Approval changes the owner's recording to approved; the owner must separately choose Send. Sending creates one ordinary sequenced message, unread state, a generic notification and a content-free live update. Retries cannot create duplicate messages or substitute another recording. Legacy/native text clients see a Voice message placeholder; Android recording/playback parity remains later work.

Owners can remove an unsent recording or withdraw a shared one. Staff can also withdraw a previously shared recording by review. Withdrawal deletes encrypted audio chunks and leaves an unavailable message placeholder. It cannot recall content already heard, downloaded or captured elsewhere.

## Review and privacy

Only assigned Global Admin, Admin or Security accounts with an authenticator-confirmed session can use Voice review in the staff workspace. Support accounts and ordinary members are excluded. Queue access, protected audio opening and decisions enter the operations audit. A decision requires the current recording version, a recent audited opening of that version, a listen acknowledgement and a reasoned note. Reviewers cannot approve their own clips. Opening audio and checking an acknowledgement do not prove that a human listened carefully; no automated safety guarantee is claimed.

Playback is an authenticated participant request, rather than a public file URL. It requires current verified availability, an accepted unblocked connection and, for the recipient, a sent clip and continuing voice opt-in. Pausing stops new submissions/sends; past permitted messages remain readable. Opt-out, restriction, block and withdrawal deny subsequent audio requests. The client clears loaded audio on safety hints, failed authority checks, hidden pages or unmount, and rechecks loaded clips every 15 seconds. This is bounded client behavior, not instantaneous deletion of another person's copy.

Audio is fetched into a temporary in-memory browser Blob only on request, with no-store/private responses. Tokens stay in Authorization headers. No automatic playback, public audio links, background recording, AI processing, transcription or listened receipts are introduced. Existing read receipts acknowledge displayed messages; they do not prove a voice message was heard.

## Encoding, storage and limits

Real FFmpeg/FFprobe processing accepts one audio track with no video or attachments. It restricts input demuxers and protocols, uses one encoding thread, bounded allocations and deadlines, strips copied metadata and produces mono AAC at 24 kHz / 24 kbps in MP4. Browser [MediaRecorder](https://developer.mozilla.org/en-US/docs/Web/API/MediaRecorder) support is feature-detected; denial and unsupported formats do not silently retry device access. Server restrictions follow the [FFmpeg protocol allowlist](https://ffmpeg.org/ffmpeg-protocols.html).

- Input: at most 2 MiB, with a 10-second upload-body deadline.
- Voice length: up to 30 seconds; encoded framing tolerance is at most 0.05 seconds.
- Normalized output: at most 256,000 bytes. No silent truncation of an overlong recording is accepted.
- One in-flight encoding request per relationship-service process. Tool deadlines bound probe/encode/probe work; capacity is a pilot budget, not a measured global performance guarantee.
- Up to five uploads/hour and twenty/day/account; five outstanding unsent clips. Removing a clip does not reset its upload quota.
- Encrypted voice storage: 5 MiB/account and 64 MiB for this pilot process/store, including chunk encryption overhead.

Normalized files use AES-256-GCM in 32 KiB chunks, bound to note, owner and chunk number, with a separate VOICE_ENCRYPTION_KEY. Retrieval verifies chunk order, authentication tags, length and file hash. The local launcher persists this seventh encryption key in ignored .local/voice-key and passes it only to relationships. Do not rotate or lose the key without a migration/backup plan. Database metadata and ordinary text messages are not encrypted by this voice-file mechanism; it is not end-to-end encryption.

Raw inputs exist only in private temporary processing directories and are deleted when processing finishes. Startup/periodic cleanup removes abandoned work older than two minutes. Unsent pending, approved and rejected clips expire after seven days; shared audio remains until withdrawal or account erasure. Minimal status/retry metadata remains until erasure. SQLite secure deletion is enabled, but backup/retention review and physical storage guarantees remain production work.

The existing photo/video original-retention rule is unchanged: originals expire 90 days after first sharing, while optimized shared copies remain. Profile video still has its separate 30-second, 480p and 2,000,000-byte output limit. Live call media still does not pass through the application server; uploaded voice files are intentionally processed and stored here.

## Exports and erasure

Personal exports include own voice preferences, own authored recording metadata and decrypted copies of own normalized files. They exclude other members' authored voice files, staff review notes, source fingerprints and encryption material. Both direct and asynchronous export projections use the same private decoder. Exports remain subject to their existing size limits and fail rather than silently omitting records.

Erasure cancels an owner's in-flight encoding, deletes authored voice notes/chunks and preferences, removes review-access rows and scrubs linked audit references. SQL resurrection fences cover all four voice tables. Other participants' authored content follows the existing shared-conversation erasure policy. Broader legal retention, consent governance and production compliance review remain open.

## API

All routes use /api/relationships and an account bearer session; service identities and privacy-only sessions cannot use member voice routes.

| Method | Route | Behavior |
| --- | --- | --- |
| GET / PUT | /connections/:id/voice-settings | Own enabled/version plus counterpart opt-in; PUT requires enabled and current version |
| GET | /connections/:id/voice-notes | Latest twenty own recordings for the connection |
| POST | /connections/:id/voice-notes | Binary audio, supported Content-Type, UUID X-Upload-Id and current X-Voice-Consent notice |
| GET | /voice-notes/:id | Authorized current metadata |
| GET | /voice-notes/:id/content | Private audio/mp4, no-store; no public URL or query token |
| POST | /voice-notes/:id/send | Current version; approved owner-controlled publication |
| POST | /voice-notes/:id/withdraw | Owner removes playback; safe to repeat |
| GET | /staff/voice-notes | Protected queue with status/after filters and bounded pagination |
| GET | /staff/voice-notes/:id/content | Audited current-version review audio |
| POST | /staff/voice-notes/:id | Version, decision, listened, note and rejection reason when applicable |

The notice version is voice-review-2026-11-06. Errors include version/idempotency conflicts, disallowed consent, unavailable authority, invalid media, storage limits and processing-busy responses. Request bodies and audio normalization finish before mutable send permission is checked again, preventing slow uploads from bypassing a block or changed opt-in.

## Deployment and verification

The local launcher generates/preserves the voice key. Compose passes it only to relationships and uses Dockerfile.relationships with FFmpeg; the pilot installer generates a missing key without replacing existing keys. Relationships has a 256 MiB container budget. Docker/Ubuntu deployment was not executed in this Windows session; TLS, FFmpeg patching/isolation, capacity, monitored review staffing, backup/restore, independently reviewed key management and physical-browser acceptance remain production requirements.

The final full backend suite passes **104 tests**, including eleven new voice tests and added erasure assertions. Production TypeScript/build checks pass. Browser QA used two fictional members and a fictional MFA reviewer in isolated temporary stores: recipient opt-in, actual MediaRecorder capture of generated audio, private review, explicit Send, decoded recipient playback to completion, withdrawal and opt-out. No real microphone was requested. At 390 CSS pixels there was no horizontal overflow. The separate synthetic build is not used by production; the fixture was stopped and removed after QA. The refreshed normal preview returned healthy responses from all eight API services and the web server, with five background workers running. All existing keys were preserved and the separate voice key was created. Browser QA retained Yoruba navigation/English fallback, showed no recorder for an account without an accepted connection, and confirmed calls remain off. See [normal preview](voice-normal-preview.jpg).

| # | Scoped acceptance check | Evidence |
| --- | --- | --- |
| 1 | Text compatibility and sequenced voice-message projection | tests/voice-integration.test.mjs; full regression |
| 2 | Default-off versioned recipient permission | tests/voice-integration.test.mjs; browser QA |
| 3 | Verified accepted women-first sending and pause enforcement | tests/voice-integration.test.mjs |
| 4 | Explicit versioned per-upload review/sharing notice | src/VoiceMessages.tsx; tests/voice-integration.test.mjs |
| 5 | Microphone-only capture, denial, unsupported/insecure contexts and track cleanup | tests/voice-capture.test.mjs |
| 6 | Real bounded audio-only encoding and safe input/output validation | tests/voice.test.mjs |
| 7 | Bounded processing and temporary-source cleanup | services/voice-normalize.mjs; tests/voice.test.mjs |
| 8 | Authenticated encryption, separated key and integrity checks | tests/voice.test.mjs; tests/voice-integration.test.mjs |
| 9 | MFA/role/version/self-review restrictions and audited content access | tests/voice-integration.test.mjs |
| 10 | Approval remains private until explicit, idempotent Send | tests/voice-integration.test.mjs; browser QA |
| 11 | Protected audio through both proxies with private response headers | tests/voice-integration.test.mjs |
| 12 | Opt-out, identity loss, block races and authority outages fail closed | tests/voice-integration.test.mjs |
| 13 | Owner withdrawal and staff revocation remove payloads and playback | tests/voice-integration.test.mjs; browser QA |
| 14 | Upload, pending, rate and encrypted-storage budgets | tests/voice-integration.test.mjs; services/voice-notes.mjs |
| 15 | Own-file export with private-field exclusion | tests/voice-integration.test.mjs |
| 16 | Erasure and resurrection guards | tests/erasure-integration.test.mjs |
| 17 | Seven-day unsent expiry and retained shared-clip policy | tests/voice.test.mjs; tests/voice-integration.test.mjs |
| 18 | Actual synthetic browser recording, moderation and decoded playback | voice-playback-mobile.jpg; tests/voice-browser-fixture.mjs |
| 19 | Mobile layout, reduced motion and lazy recorder/reviewer chunk | src/voice.css; voice-privacy-mobile.jpg |
| 20 | Full regression, production build and refreshed normal preview | tests/*.test.mjs; scripts/start-local.mjs |

![Private voice playback with fictional generated audio](voice-playback-mobile.jpg)

The [conversation photo module](PRIVATE-CONVERSATION-PHOTOS.md) is now implementation-complete. Next defined module: notification preferences and delivery outbox. Live relay activation, push/background delivery, translation/transcription, scaled storage/delivery and native parity remain separate work.
