# Video introductions and original-file cleanup

Implementation and local QA completed 6 November 2026. **100% of this module's 14 defined acceptance checks pass.** Scope: bounded video-introduction uploads, real server compression/probing, encrypted staging/storage, private playback, manual review, owner sharing, original-file retention, exports and active-store erasure. This is local implementation acceptance, not production media/security/compliance sign-off.

The user's earlier video work was retained while adding the new retention requirement. Members now open **My account → Your profile → Make your introduction**. They can upload, leave while processing, check actual queued/probing/compressing/verifying states, retry a recoverable failure, cancel processing, watch their private introduction, remove it, or explicitly share it after approval. One stored introduction and one queued/running submission per account are supported. Discovery and shared connection profiles show shared introductions with deliberate playback; nothing autoplays.

## Encoded-video requirements

The authoritative policy is `services/media-policy.json`; `services/video-policy.mjs` validates the actual encoded result. Output must satisfy all of these conditions:

- Duration greater than zero and **no more than 30 seconds**.
- **No more than 2,000,000 bytes**, using decimal MB, after compression.
- At most **480 px on the short edge and 854 px on the long edge**, preserving orientation and aspect ratio. Smaller clips are not enlarged.
- **24 fps maximum**, MP4 container, H.264 video and optional AAC audio.
- Verified positive decoded frame count, no more than 720 frames, and sanitized metadata.

FFmpeg runs with a 430 kbps video / 48 kbps mono audio budget, one decoding/encoding/filter thread, bounded allocation and an encoding timeout. It maps only the first video and optional audio stream, removes other tracks, metadata and chapters, normalizes dimensions/frame rate/pixel format, and creates a fast-start MP4. A 29.9-second encoder ceiling leaves room for final audio/frame timing at the strict 30-second output boundary. FFprobe then reads and counts actual output frames. Oversized, corrupt or nonconforming output is rejected; no asset is created from a partially verified result.

Original input is capped at **32 MiB**, 30 seconds, 9 million pixels and 60 fps, with one video track and at most one audio track. MP4, MOV and WebM are accepted; their MIME/signature and actual probed container/codec must agree with the supported pipeline. Invalid files can enter encrypted staging but never enter the profile/review asset store. Client duration labels cannot authorize an upload. The web proxy streams source uploads to the authenticated gateway; the gateway and profile service enforce byte limits. Upload bodies have a 120-second ceiling; ordinary JSON remains 64 KiB / 10 seconds.

## Private jobs and playback

Source bytes are stored in account/job/part-bound AES-256-GCM chunks. No user-supplied file path or URL becomes an encoder argument. The stateless `scripts/video-worker.mjs --watch` calls the scoped profile-service worker route. Each job receives a five-minute lease; a process handles only one video at a time. A 150-second overall cancellation deadline and per-tool deadlines bound processing. Completed output and its metadata are committed atomically; retries cannot commit a stale lease. Job source storage is capped at 256 MiB, four submissions per account per rolling hour, and 24-hour queue expiry. Transient tool/storage failures back off and stop after three attempts, with an owner retry before expiry. Invalid content fails permanently and its staged source is removed.

FFmpeg/FFprobe receive argument arrays, no shell, a file/pipe protocol allowlist and an environment without application credentials. Codec work temporarily requires plaintext files inside a private per-job directory alongside the private database, outside static web roots. POSIX directories use 0700 and input/output files use 0600; Windows also depends on user-directory ACLs. Normal completion, errors and cancellation remove that work directory. A maintenance sweep removes abandoned work directories. After an interrupted profile process, erasure waits out a still-active orphan lease rather than claiming scratch cleanup is complete. The active-store erasure hook cancels tracked child work, waits for cleanup, removes job scratch, and then removes database records. Decoder/container hardening and physical disk/WAL/backup destruction remain production validation work.

Verified MP4 bytes use the same private ownership, identity, block, hidden-discovery and accepted-connection checks as photos. Staff review requires a current Global Admin/Admin/Security role and authenticator-confirmed session; Support cannot review, and staff cannot review their own submissions. Approval/reapproval leaves sharing private. The verified owner must choose sharing; rejection/withdrawal resets it. Review notes remain staff-only. AI moderation stays inactive.

Content endpoints require the ordinary bearer session on each new fetch and support private single-byte-range responses, suffix ranges, 206/Content-Range and rejection of invalid/multiple ranges. Headers remain private/no-store through both proxies. The web player downloads at most the 2 MB compressed clip into a temporary authenticated Blob URL after a user action, uses native controls, and revokes that URL on unmount. This is access control, not DRM: previously viewed/downloaded copies cannot be recalled.

## Original-file retention: 90 days

Both new photo originals and successfully compressed video originals are retained encrypted, separate from optimized copies. **First explicit sharing sets automatic deletion to 90 days later.** Changing visibility, withdrawing approval or sharing again does not extend that first-share deadline. Unshared originals expire 90 days after compression as well. Originals already expired cannot be revived by sharing.

Cleanup runs during the video worker cycle, member/export access, and minute maintenance while services are running. Stopped services clean up when restarted; deletion is due-time based, not a timer that requires a member to stay signed in. Cleanup removes original metadata and all encrypted original chunks while leaving optimized shared media untouched. Explicit member removal and account erasure remove originals sooner. Legacy photos whose originals were already discarded cannot acquire a fabricated original.

Retained originals have a 1 GiB aggregate storage guard. Deletion immediately makes database pages reusable; new profile databases also enable incremental vacuum, and maintenance attempts incremental reclamation and WAL truncation when locks permit. Existing stores continue to reuse freed pages; migration to incremental vacuum and backup-file reclamation are separate operator maintenance. Already prepared personal-data exports may retain the member's earlier original copy until their separate 24-hour expiry or removal. This product retention rule does not complete broader legal hold, lawful-retention or backup policies.

The owner sees the original-cleanup date. Original bytes have no public/staff media URL. Password/MFA-confirmed personal-data exports include the member's retained original as ordered base64 chunks, alongside the normalized MP4. Staff notes, other members' files, encryption keys and queued source payloads remain excluded. Profile background exports now allow 96 MiB per profile store and 128 MiB per combined job, preserving bounded pages and the 256 MiB assembled-storage ceiling. The synchronous export remains capped; larger retained-media accounts use background exports.

## API and deployment

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/api/profiles/me/video` | Own asset, recent jobs, actual phase, cleanup date, processing availability and worker heartbeat |
| POST | `/api/profiles/me/video` | Raw MP4/MOV/WebM original, `Content-Type`, unique `X-Upload-Id` |
| POST | `/api/profiles/me/video/jobs/:id/cancel` | Cancel owned queued/running/failed work and clear staged bytes |
| POST | `/api/profiles/me/video/jobs/:id/retry` | Retry an unexpired recoverable failure |
| POST | `/api/profiles/me/media/:id/sharing` | Current media version and explicit `published` choice |
| POST | `/api/profiles/me/media/:id/remove` | Current version; removes the normalized asset and retained original |
| GET | `/api/profiles/media/:id/content` | Authorized MP4, optionally one valid `Range` |
| GET | `/api/profiles/media/review?kind=video&status=pending_review` | Existing role/MFA-gated review queue with video filter |

The existing review detail/content/decision routes support `kind: video`. Internal `POST /internal/videos/run` accepts only the scoped `video-worker` identity; the gateway rejects internal routes/service identities. The local launcher starts the video worker and supplies `MEDIA_ENCRYPTION_KEY` only to profiles. FFmpeg and FFprobe version 6 or newer are prerequisites. They can be provided via `FFMPEG_PATH`/`FFPROBE_PATH`, the system PATH, or the local tool directory.

On Windows, `powershell -File ops/install-video-tools.ps1` installs only FFmpeg/FFprobe into ignored `.local/tools/ffmpeg/bin`, checking a reviewed release checksum. This session used Gyan's FFmpeg **9.0.2** release; archive SHA-256: `60f467265b1e312373dbcd92200c2618a74850f98d3d078e94296bb3fa2047ba`. The script fails if the current download no longer matches that reviewed checksum. A changed release requires a new source/version review, not bypassing validation.

The profile Docker image installs FFmpeg from Alpine packages, runs as the node user, and reserves a 768 MiB service limit for Node plus codec child work. New `/data` volumes inherit the image's node ownership; older root-owned profile volumes require an operator ownership migration before switching this image. A separate stateless video-worker service and upload/playback nginx routes are included. Docker/nginx execution is unverified on this host; full 4 GB/2 CPU production load and physical mobile benchmarks remain outstanding.

## Acceptance evidence

| Check | Evidence | Result |
| --- | --- | --- |
| Source size/type/container/track/pixel/frame-rate/duration bounds | video.test.mjs, video-integration.test.mjs | Pass |
| Actual 30-second encode obeys 2 MB, 480p, 24 fps and codec limits | video.test.mjs | Pass |
| Landscape, portrait, WebM, optional audio and metadata normalization | video.test.mjs | Pass |
| Encrypted sources, normalized clips and originals; no public original URL | video-integration.test.mjs, media.test.mjs | Pass |
| Persistent queue, exclusive leases, concurrent worker calls and expired-lease recovery | video-integration.test.mjs | Pass |
| Safe retries, tool outages, rate limits, cancellation and queue expiry | video-integration.test.mjs | Pass |
| Private moderation and explicit verified-owner sharing/withdrawal | video-integration.test.mjs, browser review evidence | Pass |
| Authenticated playback, private range responses and safety checks | video-integration.test.mjs, video-private-playback.jpg | Pass |
| Ninety-day first-share/unshared cleanup without deleting optimized media | video.test.mjs, video-integration.test.mjs | Pass |
| Scratch cleanup on completion, failure and running-job cancellation | video.test.mjs, video-integration.test.mjs | Pass |
| Export reconstructs the owner's safe video and retained original | video-integration.test.mjs | Pass |
| Erasure removes jobs, sources, originals and clips; late-write fences | erasure-integration.test.mjs | Pass |
| Browser queue → private playback → review → owner sharing; 390 px layout | video-queued.jpg, video-review-desktop.jpg, video-introduction-mobile.jpg, video-original-retention-mobile.jpg | Pass |
| Actual worker CLI, local verified codec tools, production web build and regression suite | video-integration.test.mjs; 50 backend tests | Pass |

Browser QA used separate fictional accounts and synthetic test-pattern clips submitted through the real upload API. Native browser playback reached readyState 4, decoded 854×480 frames and advanced time while playing. Staff approval kept sharing off; the owner then shared explicitly. At 390 px, the document width was 375 px with no horizontal overflow. No real member media was uploaded, changed or deleted during QA. Android was not changed or rebuilt.

The next discrete module is moderation enforcement and appeals. Automated scanning, global storage/CDN, provider integrations, independent security/legal validation and native parity remain in the retained platform scope. Android remains last.

Primary implementation references: [FFmpeg command documentation](https://github.com/FFmpeg/FFmpeg/blob/master/doc/ffmpeg.texi), [FFprobe documentation](https://github.com/FFmpeg/FFmpeg/blob/master/doc/ffprobe.texi), and [Windows build source](https://www.gyan.dev/ffmpeg/builds/).

Live calls remain a separate unimplemented workstream. The user-requested architecture uses WebRTC direct media where possible, lightweight app-server signaling, and a separate TURN relay for networks/privacy settings that require it. Completing stored introductions does not implement calling. See [planned call transport](ARCHITECTURE.md#planned-live-call-transport).
