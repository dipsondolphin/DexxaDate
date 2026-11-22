# Private profile photos

Implementation and local QA completed 6 November 2026. **100% of this module's 12 defined acceptance checks pass.** Scope: bounded profile-photo upload, normalization, encrypted storage, manual review, owner-controlled sharing and authenticated access in the current local pilot. Production media infrastructure and automated moderation remain open. [Video introductions](VIDEO-INTRODUCTIONS.md) · [Profile voice introductions](PROFILE-VOICE-INTRODUCTIONS.md)

Members open **My account → Your profile**. After saving their profile, they can upload up to 10 photos one at a time, preview their private collection, reorder photos, and remove them. Members select at least three approved photos and share them together to make their gallery visible. Once the gallery is shared, members can share more approved photos individually. The chosen order sets the lead photo in discovery and the order on shared connection profiles. The 20-field profile-completion and referral calculation uses the profile's written fields. Photos go through a separate review and sharing flow, and sharing requires current identity verification.

## Processing and storage

- Input is an authenticated raw-body POST with a random `X-Upload-Id`, not a public object-store link or user-provided URL. Original filenames are not retained. The browser retries the same selected file using the same identifier.
- Only still JPG, PNG and WebP are accepted. MIME and magic bytes must agree before decoding. SVG, HTML, GIF, video, malformed/truncated images, animation, dimensions below 128×128 and images above 12 million pixels are rejected. Input is limited to 4 MiB at web, gateway and profile service.
- Sharp 0.35.5 applies EXIF orientation, bounds output to 1600×1600 without enlargement, flattens transparency, strips metadata and emits WebP. Encoded output must fit within 1 MiB. A single normalization runs at a time, with one libvips thread, a 16 MiB Sharp cache and an 8-second processing deadline. Concurrent processing attempts receive retryable 429 responses. Photo request-body deadlines allow 60 seconds for slower mobile uploads; ordinary JSON bodies retain their 64 KiB/10-second bounds. The deployment upload route streams its request to the gateway without nginx request-body disk buffering.
- Normalized bytes are split into 48 KiB chunks and encrypted with AES-256-GCM, with random IVs and authenticated asset/account/part context. The private profile SQLite database stores ciphertext, ownership metadata and review state. Photo normalization never writes a plaintext original file. New originals are retained in encrypted chunks for the requested 90-day policy. The current global encrypted-media storage ceiling is 512 MiB. Each member can retain 10 photos and make 12 successful photo uploads per rolling hour. Larger-scale capacity and storage providers remain separate production work. [Video and original retention](VIDEO-INTRODUCTIONS.md)
- Configure `MEDIA_ENCRYPTION_KEY` as 64 hex characters. The local launcher generates/preserves `.local/media-key` and supplies it only to profiles. The installer generates a deployment key; Compose supplies it only to profiles. Missing keys disable uploads and fail content reads closed; damaged ciphertext fails integrity checks. Keep this key with the encrypted data during backup/restart. Rotation/re-encryption and KMS operation are not implemented in this module.
- Upload retry records survive removal for up to 24 hours and prevent a late retry from recreating a removed image. Reusing an identifier with different bytes is rejected. Duplicate normalized photos are checked within the owner's collection. Source hashes, ciphertext and staff notes are not exposed to other members.

## Review and sharing

Every upload begins as `pending_review`, with sharing off. Only the owner and authorized reviewers can fetch its bytes. **Manual review is active; AI moderation is inactive.** This is a publishing gate, not an automated guarantee that a human reviewer will catch every policy violation.

Global Admin, Admin and Security staff can open **Staff workspace → Photo review** after an authenticator-confirmed sign-in. Support staff and non-MFA sessions are denied. Each request checks current role authority with the relationship service and fails closed if that authority is unavailable. Staff cannot review their own photos. Review decisions use the current photo version, an explicit approve/reject decision and an internal note; rejections also require a policy reason. The UI requires a review acknowledgment. Competing stale reviews and stale owner updates return 409. Review history is recorded separately and is staff-only.

Approval leaves sharing off. The verified owner chooses which approved photos to share. Withdrawing approval immediately makes that photo private. If removal, withdrawal, or unsharing drops the gallery below three, the gallery becomes private and the owner must choose a complete set again. Existing galleries with fewer than three shared photos are private until the owner shares a complete set. Owners and authorized reviewers retain access to private photos.

## Access and removal

Photo bytes require the normal bearer session on every request. No photo token is placed in an image URL or browser storage. The web client lazily fetches authenticated bytes into temporary Blob URLs, revoking them on refresh/unmount. Auth, gateway and web preserve `image/webp`, private `no-store`, `nosniff`, same-origin resource policy and a restrictive content response policy. The nginx app policy permits local Blob images. Private API responses are excluded from the offline cache.

Other members can fetch approved, shared photos in galleries with at least three such photos. They must have a currently verified session and pass current target identity and block checks. Hidden profiles remain unavailable to new discovery. An existing accepted connection can still view an eligible shared gallery unless blocked. Both block directions prevent content access. Auth, identity and safety-authority outages fail closed. The service rechecks the asset and photo count after asynchronous safety checks. Staff use a separate role-gated content route.

Owner removal deletes active encrypted chunks, the asset and its associated photo review notes. Existing personal-data export snapshots can still contain the owner's previously captured copy until that export is removed or expires. Removal/withdrawal cannot recall copies already downloaded or photographed. Legal retention decisions, evidence-preservation policy, backup/WAL destruction, individual-photo appeals and staffed review service levels remain production governance work.

## Exports and account erasure

Both scoped export paths include the owner's normalized WebP bytes as ordered base64 `photoFiles` records, alongside photo metadata. Concatenate decoded `content` fields by `assetId` and increasing `part` to reconstruct a file; the metadata contains its byte count and SHA-256. Fixed small chunks fit the background export page limits. Other members' images, staff notes and encryption keys remain excluded. Existing overall export size limits still apply.

The profile erasure participant removes photos, encrypted chunks, gallery settings, upload retry records and owned review notes. If an erased member reviewed another member's photo, the retained decision uses an anonymized reviewer and redacted note. Native SQLite resurrection fences cover every new owned media table. Account deletion disables access through live auth authority before final cleanup. Physical backup destruction remains outside the active-store erasure module.

## API

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/api/profiles/me/media` | Own collection, versions, capacity and configuration state |
| POST | `/api/profiles/me/media` | Raw image bytes; correct `Content-Type`, unique `X-Upload-Id` |
| PUT | `/api/profiles/me/media/order` | Complete ordered `ids` plus current collection `version` |
| POST | `/api/profiles/me/media/sharing` | Current collection `version` and 3–10 approved photo `ids` to share together |
| POST | `/api/profiles/me/media/:id/sharing` | Current asset `version`, boolean `published` |
| POST | `/api/profiles/me/media/:id/remove` | Current asset `version` |
| GET | `/api/profiles/:account/media` | Eligible member's approved/shared photo metadata |
| GET | `/api/profiles/media/:id/content` | Owner/eligible-member authenticated WebP bytes |
| GET | `/api/profiles/media/review?status=pending_review&after=...` | Role-gated queue, 20 rows with cursor; approved/rejected filters also supported |
| GET | `/api/profiles/media/review/:id` | Role-gated metadata and recent internal review history |
| GET | `/api/profiles/media/review/:id/content` | Role-gated review image |
| POST | `/api/profiles/media/review/:id` | `version`, `decision`, internal `note`, and rejection `reason` when required |

The internal relationship media-access check is scoped to the profile service. Public gateway routes reject all internal paths and scoped service identities. Photo IDs are opaque references, not access grants.

## Acceptance evidence

| Check | Evidence | Result |
| --- | --- | --- |
| Bounded raw uploads through web/gateway/service; no public upload URL | media-integration.test.mjs | Pass |
| Still-image signature/decoder checks, dimensions, orientation and metadata removal | media.test.mjs | Pass |
| Account/asset/part-bound encryption and tamper rejection | media.test.mjs, media-integration.test.mjs | Pass |
| 10-photo cap, three-photo sharing minimum, hourly limit, retry identity, duplicate rejection, reorder and removal | media-integration.test.mjs | Pass |
| Quarantine, approval and explicit verified-owner sharing | media-integration.test.mjs | Pass |
| Current staff role/MFA, no self-review, version conflicts and internal review history | media-integration.test.mjs | Pass |
| Authenticated private bytes, blocks, hidden discovery and accepted connections | media-integration.test.mjs | Pass |
| Approval withdrawal resets sharing and blocks member content reads | media-integration.test.mjs | Pass |
| Multi-chunk own-image export through synchronous and background workflows | media-integration.test.mjs | Pass |
| Active erasure cleanup, reviewer anonymization and media resurrection fences | erasure-integration.test.mjs | Pass |
| Restart, missing key, corrupted storage and authority outages fail closed | media-integration.test.mjs | Pass |
| Desktop/390 px gallery, actual browser upload and staff review; no horizontal overflow | profile-photos-mobile.jpg, profile-photos-desktop.jpg, profile-photo-review.jpg, profile-photo-review-mobile.jpg | Pass |

The full backend regression suite passes 47 tests; the TypeScript/production web build passes. UI fixtures were isolated fictional accounts with generated geometric pictures. No real member photo or account was changed during QA. Docker/nginx configuration is supplied but container execution remains unverified because Docker is unavailable on this host. Native apps were not changed or built.

## Video requirement retained

The user requested **30 seconds maximum, lower resolution and no more than 2 MB after compression**. The shared policy and output validator now specify **≤30 seconds, ≤2,000,000 encoded bytes, ≤480 px short edge / 854 px long edge, ≤24 fps, MP4/H.264 and optional AAC audio**. The encoder budget is 430 kbps video + 48 kbps audio, leaving container overhead below 2 MB for a full-length clip; actual output must still be probed and byte-counted. Boundary tests reject excess duration, size, resolution, frame rate and incompatible codecs.

Video compression/probing, encrypted storage and private review are now implemented. See [video introductions and original cleanup](VIDEO-INTRODUCTIONS.md). Client-supplied duration/file labels cannot authorize an encoded result. The next module is moderation enforcement and appeals. Android remains last.

Implementation references: [Sharp input limits](https://sharp.pixelplumbing.com/api-constructor/) and [default metadata removal/output behavior](https://sharp.pixelplumbing.com/api-output/). These describe library behavior; the repository's tests verify the configured workflow.
