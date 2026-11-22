# Private conversation photo attachments

Updated 6 November 2026. **20/20 scoped backend/web implementation checks passed.** This module adds reviewed photos to account conversations. Profile galleries remain separate. AI is inactive, live calls remain off pending TURN validation, and Android remains deferred.

## Member flow

In an accepted Messages thread, expand Private photo sharing. Incoming photos start off for every connection. A recipient can allow or turn off photos with a versioned setting. Voice permission does not enable photo permission.

A sender must confirm private staff review/sharing consent, choose a still JPG, PNG or WebP, preview it locally and submit it for review. Both members must be currently verified and available. Sending requires an accepted, unblocked, unpaused connection. A woman may begin a conversation with an approved photo; a man can reply only after she has begun. Recipient opt-in never bypasses women-first initiation.

Pending photos are private to their owner and authorized reviewers. Approval does not share anything: the owner separately chooses Send photo privately. Sending creates one sequenced message with unread state, a generic notification and a content-free live hint. Immutable upload IDs, versioned review/publication and idempotent Send prevent retry substitution and duplicate messages. Older/native clients see a Photo message placeholder; native viewing and uploads remain later work.

Recipients see a private-photo card. The optimized image is fetched only after View private photo; it does not automatically load into the feed. A native focus-trapping dialog displays the decoded image, with keyboard dismissal and an explicit close button. Loaded viewing closes on hidden pages, unmount, failed authority, opt-out or withdrawal, with live hints plus ten-second status rechecks. This is bounded client behavior, not instantaneous deletion of an image already delivered to another device.

Owners can remove an unsent photo or withdraw a sent one. Authorized reviewers can withdraw a shared photo. Both actions delete its original and optimized chunks and leave an unavailable message placeholder. Copies, exports and screenshots already made cannot be recalled.

## Encoding and protected storage

The shared, tested photo normalizer checks actual signatures and formats, rejects animated/unsupported images and enforces at least 128 × 128 pixels, at most 12 megapixels and a 4 MiB input. It orients, resizes inside 1600 × 1600, flattens transparency and generates WebP up to 1 MiB with a bounded processing timeout. Copied EXIF/location metadata is removed from optimized images, matching [Sharp output behavior](https://sharp.pixelplumbing.com/api-output/). Tests inspect decoded output and verify source EXIF is absent.

One photo upload/normalization slot per relationship-service process limits concurrent decoding. Pilot budgets are five uploads/hour, twenty/day/account, five outstanding unsent photos, 32 MiB encrypted photo storage/account and 256 MiB total. Storage checks include originals, optimized images and encryption overhead. Removing a photo does not reset upload quota. These are safety limits, not measured global capacity or final paid-plan entitlements.

Original and optimized variants use AES-256-GCM in 32 KiB chunks, bound to photo ID, owner, variant and part number. A separate CHAT_PHOTO_ENCRYPTION_KEY protects these files; profile-photo and voice keys are not reused. Content reads verify chunk order, authentication tags, byte length and optimized-file hash. Metadata and ordinary text messages remain outside this file-encryption mechanism; it is not end-to-end encryption.

Ordinary owner, reviewer and recipient content routes return **only optimized WebP**. Originals have no viewing endpoint, public URL or tokenized query link. Private responses use Authorization headers, no-store/private caching and same-origin/nosniff/sandbox protections through both web and gateway proxies. The browser uses a temporary Blob URL for viewing and revokes it when closed. Original files remain available only in their author's protected personal-data export while retained.

## The 90-day original rule

At compression, an unshared photo and its original receive a 90-day expiry. At the first successful Send, shared_at is recorded and original_delete_at becomes first-sharing time plus 90 days. Repeated Send requests cannot extend it. Original expiry removes **only original chunks**, leaving a sent optimized image available. Shared optimized photos remain until withdrawal or account erasure. Unshared pending, approved and rejected photos expire after 90 days and lose both variants. Minimal lifecycle/retry metadata remains until erasure.

Cleanup runs on photo routes, exports and a one-minute service timer. If the service is stopped, cleanup resumes when it runs again. Existing authorized export snapshots follow the separate export TTL; copies already issued and production backups need their own retention controls. Profile photo/video retention is unchanged. Profile videos still have their separate 30-second, 480p, 24 fps and 2,000,000-byte output limits.

## Review, safety and privacy

Conversation photos have their own queue in Staff workspace. Only assigned Global Admin, Admin and Security accounts with an authenticator-confirmed session can review; Support and ordinary member sessions cannot. The queue exposes optimized photos, never originals. Queue access, private content opening and review decisions enter the operations audit.

Review requires the current version, a recent audited opening of that version, a viewed acknowledgement and an internal note; rejection also requires a reason. Reviewers cannot approve their own uploads. A rejected photo must be opened again before a later decision. Reapproval does not share it. A previously sent photo can only be withdrawn by review. Human review is a gate, not an automated guarantee that unsafe content will always be detected.

Publication and protected viewing recheck current account, identity, connection and recipient permission. Slow uploads consume their bodies before the final checks, and permissions are checked again after normalization. A block or changed permission cannot be bypassed by finishing an older request. Photo erasure prevents a still-running decode from committing personal data, although native decoding can continue until its bounded timeout.

Personal exports include own photo permission, authored photo metadata and decrypted own optimized/original chunks. They exclude other members' authored photos, staff notes, source hashes and encryption material. Both direct exports and encrypted asynchronous snapshots are tested. Erasure removes authored photos and both variants, preferences and review-access rows, scrubs linked audit references and applies SQL resurrection guards. Other members' authored material follows the existing shared-conversation erasure policy. Broader retention/legal review, protected backups and production key management remain outstanding.

## API

All routes are under /api/relationships and require member bearer authentication. Public gateway service tokens and privacy-only sessions are excluded.

| Method | Route | Contract |
| --- | --- | --- |
| GET / PUT | /connections/:id/photo-settings | Own enabled/version and counterpart opt-in; PUT explicit enabled/current version |
| GET | /connections/:id/photos | Latest twenty own photo submissions |
| POST | /connections/:id/photos | Binary still image; correct Content-Type, UUID X-Upload-Id and X-Photo-Consent |
| GET | /conversation-photos/:id | Authorized current metadata |
| GET | /conversation-photos/:id/content | Optimized WebP only; participant checks, no public URL |
| POST | /conversation-photos/:id/send | Approved owner photo and current version |
| POST | /conversation-photos/:id/withdraw | Owner removes both variants, safe to repeat |
| GET | /staff/conversation-photos | MFA-protected status/after queue, bounded pagination |
| GET | /staff/conversation-photos/:id/content | Audited optimized review image |
| POST | /staff/conversation-photos/:id | Current version, decision, viewed acknowledgement, note and rejection reason |

The notice is chat-photo-review-2026-11-06. Uploads allow 4 MiB and a 60-second body deadline; processing, authority and proxy deadlines remain bounded. Invalid formats, stale versions, unavailable authority, busy processing and quota limits return errors without sharing the photo.

## Deployment and evidence

The local launcher creates/preserves ignored .local/chat-photo-key and passes it only to relationships. Compose/installer support the same separate key. Dockerfile.relationships now installs the locked runtime dependencies, including Sharp, alongside the existing FFmpeg requirement. The 256 MiB relationship-container budget remains a pilot setting. Docker/Ubuntu deployment, TLS, independent security review, physical-device and load testing, managed keys/backups, and staffed moderation operations were not validated here.

The final full suite passes **111 tests**, including seven new photo tests and extended account-erasure assertions. TypeScript and production builds pass. An isolated browser fixture used two fictional members, a fictional MFA reviewer and a clearly labeled generated illustration. It verified recipient opt-in before upload, pending privacy, approval without publication, explicit Send, deferred image fetching, actual 1200 × 800 decoding, private viewing, withdrawal closing the open viewer and opt-out. The 390 CSS-pixel layout had no horizontal overflow. No real member image was used. The fixture was stopped and removed afterward. The refreshed normal preview returned eight healthy API responses and web HTTP 200, with all five background workers running. All seven prior encryption keys were preserved and the new photo key was confirmed distinct. Yoruba navigation and English fallback remained intact; an account without an accepted connection had no photo-upload control. Calls and external providers stayed off. See [normal preview evidence](chat-photo-normal-preview.jpg).

| # | Scoped acceptance check | Evidence |
| --- | --- | --- |
| 1 | Independent default-off versioned photo permission | tests/chat-photos-integration.test.mjs |
| 2 | Verified accepted women-first sending and pause restrictions | tests/chat-photos-integration.test.mjs |
| 3 | Explicit versioned review/sharing notice before upload | src/ChatPhotos.tsx; tests/chat-photos-integration.test.mjs |
| 4 | Actual format/signature, still-image, dimension and byte validation | tests/chat-photos.test.mjs |
| 5 | Real optimized WebP output with source EXIF removed | tests/chat-photos.test.mjs; tests/chat-photos-integration.test.mjs |
| 6 | Separate-key authenticated encryption bound to file variant and owner | tests/chat-photos.test.mjs |
| 7 | Pending/approved photos remain private until owner Send | tests/chat-photos-integration.test.mjs; browser QA |
| 8 | MFA, role, self-review, current-version and audited-opening controls | tests/chat-photos-integration.test.mjs |
| 9 | Idempotent sequenced publication with unread/notification behavior | tests/chat-photos-integration.test.mjs |
| 10 | Participant-only optimized delivery through both proxies | tests/chat-photos-integration.test.mjs |
| 11 | No automatic private-image fetching or original viewing route | src/ChatPhotos.tsx; services/chat-photos.mjs; browser QA |
| 12 | Opt-out, identity loss, authority outage and slow-upload block race | tests/chat-photos-integration.test.mjs |
| 13 | Owner/staff withdrawal removes both variants and closes viewing | tests/chat-photos-integration.test.mjs; chat-photo-withdrawal-mobile.jpg |
| 14 | First-sharing 90-day original deadline cannot be extended by retries | tests/chat-photos-integration.test.mjs |
| 15 | Original expiry retains sent optimized files; unshared expiry cleans both | tests/chat-photos-integration.test.mjs |
| 16 | Own direct/asynchronous export includes retained originals without peer/staff data | tests/chat-photos-integration.test.mjs |
| 17 | Erasure cleans all photo tables and fences resurrection | tests/erasure-integration.test.mjs |
| 18 | Upload, rate, storage and pending budgets | tests/chat-photos-integration.test.mjs; services/chat-photos.mjs |
| 19 | Actual private browser viewing at 390px, modal controls and reduced motion | chat-photo-viewing-mobile.jpg; src/chat-photos.css |
| 20 | Full regression, production build, preserved keys and normal preview refresh | tests/*.test.mjs; scripts/start-local.mjs |

![Private viewing of a generated QA image](chat-photo-viewing-mobile.jpg)

Next defined module: notification preferences and delivery outbox. Native photo parity, additional attachment formats, push activation, live relay validation, AI features and scaled production operation remain separate work.
