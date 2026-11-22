# Consent-based voice and video calls

Updated 6 November 2026. **20/20 scoped implementation checks passed; live activation is pending.** This module delivers foreground web calling, server consent/session controls and separate-relay configuration. The normal pilot keeps calls off. Android remains deferred until major backend/web coding is complete; AI is inactive.

## Member experience

Only the initiating woman can invite someone to a voice or video call, after the connection is mutually accepted and she has begun the text conversation. Both accounts must remain verified, available and unpaused. Each invitation identifies one media kind. The recipient can decline, require the private relay or end the call. A voice call cannot silently upgrade to video; a new video invitation needs fresh consent.

Each participant confirms a per-call microphone/camera notice. Devices stay off until that person submits consent. The web UI offers mute, camera off/on for video, hang-up and End call & block connection. Blocking permanently closes the connection; existing Conversation safety supports reports after a call. Solace does not record or transcribe calls. Another participant could still record outside Solace.

The dialog traps focus, supports keyboard dismissal and scrolls on small phones. Calls end when the page becomes hidden or the inbox unmounts. They are deliberately foreground-only: no background calling, native incoming-call screen or push delivery is delivered here. Incoming invitations appear while an authenticated inbox is open. A signed-out or expired session must sign in again; the client never automatically recaptures devices after failure or restart.

## Media path and network privacy

The application server handles account authority, consent, metadata and a bounded offer/answer exchange. It does **not** carry live audio/video, run an SFU, transcode, store or record call media.

The production default is relay-only. Configure TURN on a separate host, with authenticated, short-lived credentials, TLS, restricted peer destinations and bandwidth/allocation limits. The application Compose stack does not install TURN on the small app server. [coturn configuration and REST credentials](https://github.com/coturn/coturn/blob/master/README.turnserver) describe its temporary HMAC-SHA1 credential scheme. The shared relay secret stays in the relationship service; participants receive only an expiring, call/side-specific credential.

If the operator enables direct mode, **both** participants must allow it on that invitation. The notice explains that the other member may learn their network address. Either person can require relay-only transport. A direct session may still use the separate relay when network conditions require it. No fallback exposes a network address after either participant chose relay-only. See the browser's [ICE transport policy](https://developer.mozilla.org/en-US/docs/Web/API/RTCPeerConnection/RTCPeerConnection).

Browser WebRTC uses DTLS/SRTP transport. This implementation is not an independently verified identity-bound end-to-end encryption protocol. The application can inspect signaling while setting up the call. It cannot force a malicious, modified peer to stop an already established peer-to-peer media path: normal clients close their tracks/peer connection on ending, safety changes or lost authority, and the server refuses further signals and credentials. See [WebRTC connection behavior](https://developer.mozilla.org/en-US/docs/Web/API/WebRTC_API/Perfect_negotiation).

## Authority and resource limits

- Invitations bind to the caller's revocable auth session. Acceptance claims one recipient session using the current invitation version. Another signed-in device cannot obtain that call's credentials or signaling, but an owner can end their call for safety.
- Every protected setup/heartbeat request checks current identity, membership session and connection state. Private auth lookup uses hashed session references and a service-scoped internal route; it is unavailable through the public gateway. Privacy-only and service-scoped identities cannot use member call APIs.
- Blocking, closing or pausing a connection ends its call. Identity loss, deletion, revocation and auth outages deny setup/heartbeat. A five-second sweep checks active calls, with bounded auth timeouts; clients stop media when a check fails. This is bounded detection, not a guarantee of instantaneous revocation.
- Request bodies are consumed **before** the final authority check. A slow signaling upload cannot finish after a block. JSON is capped at 64 KiB; SDP at 48,000 bytes and 100 candidates. Only an audio/video offer and answer are accepted; no data channels or renegotiation. Relay-only candidate descriptions reject host/reflexive candidates and strip related-address hints.
- One current call per participant; at most 16 active calls in this pilot process. Up to six invitations per initiating account per hour, with 30 seconds between invitations on one connection. Call API traffic also has a separate per-account rate limit.
- Ringing expires after 60 seconds, setup after 45 seconds, missing client heartbeats after 20 seconds. Maximum duration is 30 minutes **or either bound auth token's expiry, whichever comes first**. Current auth tokens last 15 minutes, so most calls are shorter than 30 minutes. There is no transparent refresh during a call.
- Heartbeats run every five seconds; active metadata refreshes every two seconds. Signaling is non-trickle with at most one offer and one answer per call. Restart ends previous sessions and clears their locks rather than resuming media.

A brief transport interruption or temporary authorization request failure pauses outgoing audio and video. Within an eight-second recovery window, the same foreground call can continue if the transport returns and a fresh heartbeat confirms authority. Existing mute and camera choices are preserved. A rejected heartbeat, closed connection or expired recovery window stops the tracks and requires a fresh invitation. Signaling retries reuse the exact offer or answer and request ID. An expired 20-second server heartbeat lease cannot be revived by a late request, even before the background sweep runs. Media still travels by WebRTC directly or through a separate TURN host according to both members’ consent. See the [WebRTC connection state specification](https://www.w3.org/TR/webrtc/#rtcpeerconnectionstate-enum).

These are local pilot budgets, not a measured capacity guarantee for 4 GB / 2 CPU or a multi-instance service. Global throttling and scaled signaling remain production work.

## Capture, storage and privacy

Production capture uses the browser's [secure-context permission flow](https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/getUserMedia). A voice invitation never requests a camera. Video requests up to 854 × 480 at 24 fps, with lower preferred dimensions/frame rate; sender bitrate targets are 450 kbps video and 32 kbps audio where the browser supports them. These are best-effort browser controls, not fixed output guarantees. Call media is never uploaded for compression.

Call state stores participant/connection identifiers, media kind, consent version/times, network choices, lifecycle times, session hashes while active and terminal reason. SDP/ICE descriptions exist only in a bounded in-memory room map and are removed on end/restart. No SDP, candidate addresses, relay credentials, raw session tokens or live media are stored in the call ledger. Completed sessions clear their binding hashes. Request retry hashes are not exported.

Own personal-data exports include an explicit call-history projection. Erasure ends calls first, deletes busy locks, removes session/retry references and replaces the erased participant's ledger reference with the existing erased-account identifier. This is pseudonymization of shared minimal metadata, not proof of irreversibly anonymous data or complete GDPR compliance. Existing account-erasure SQL fences cover both call tables. Production retention, protected backups and legal review remain open.

Profile video policy is separate and unchanged: maximum 30 seconds, 480p, 24 fps and 2,000,000 bytes after compression. Original photo/video files expire 90 days after first sharing, or after compression while unshared; optimized shared copies remain.

## API

All routes below use /api/relationships and an account session in the Authorization header. A call ID belongs only to its two participants. The gateway never accepts internal service credentials as public member authentication.

| Method | Route | Body / behavior |
| --- | --- | --- |
| GET | /calls | Capabilities, current own invitation/session and latest ten own entries |
| POST | /connections/:id/calls | kind (voice/video), UUID clientId, consent:true, noticeVersion, direct:boolean |
| GET | /calls/:id | Own lifecycle metadata |
| POST | /calls/:id/accept | Current version and fresh consent/noticeVersion/direct choice |
| POST | /calls/:id/decline | Recipient declines a ringing invitation |
| POST | /calls/:id/end | Either participant ends or cancels; devices stop locally first |
| GET | /calls/:id/ice | Accepted session's short-lived ICE configuration |
| POST | /calls/:id/signals | UUID clientId, correct offer/answer type and bounded sdp |
| GET | /calls/:id/signals | Only counterpart offer/answer; no signaling history |
| POST | /calls/:id/heartbeat | connected:boolean only; both sides required for active metadata |

Unchanged retries return the original invitation/signal. Changed retry content, stale versions and another device claiming a bound session return conflicts. Ringing does not permit credentials or SDP exchange.

## Deployment and activation

[ops/calls.env.example](../ops/calls.env.example) keeps all call features off. Live activation requires an HTTPS app origin, CALLS_MODE=live, CALLS_LIVE_ENABLED=true, a valid separate TURN hostname/key and explicit CALLS_TURN_SEPARATE_CONFIRMED / CALLS_TURN_VALIDATED flags. These operator flags record deployment assertions; they do not perform a network or independent security audit. Credentials go only to relationships in the local launcher and Compose configuration.

[ops/turnserver.conf.example](../ops/turnserver.conf.example) is an **unvalidated deployment template**, not an installed relay. On a separate approved host, configure public/listening addresses, certificates, private static-auth-secret, firewalls, private-network denial and operational limits. Validate the actual coturn version/configuration, UDP and TLS/TCP allocation, relay-only address protection, restrictive/symmetric NAT, two real networks, physical mobile browsers, expiry, revocation, abuse and measured bandwidth. Do not set the validation flag merely because unit tests pass. Also complete privacy/security review, protected secrets/storage, monitoring and production capacity testing before activation.

The loopback-only test mode can allow direct synthetic calls without a relay; it cannot activate live mode. No actual relay service, real device permission or external TURN path was tested in this module.

## Acceptance evidence

| # | Defined implementation check | Evidence |
| --- | --- | --- |
| 1 | Default-off and explicit live/test activation boundaries | tests/call-domain.test.mjs |
| 2 | Women initiate only in verified, accepted, started conversations | tests/call-integration.test.mjs |
| 3 | Both parties confirm per-call notice and immutable media kind | tests/call-integration.test.mjs; browser consent check |
| 4 | Either member can require relay; direct needs both choices | tests/call-domain.test.mjs; tests/call-integration.test.mjs |
| 5 | Participant ownership, device binding and service/privacy exclusion | tests/call-integration.test.mjs |
| 6 | Busy locks, invitation cooldown and hourly limits | tests/call-integration.test.mjs |
| 7 | Versioned acceptance and immutable retry keys | tests/call-integration.test.mjs |
| 8 | Bounded encrypted audio/video-only signaling and relay candidate policy | tests/call-domain.test.mjs; tests/call-integration.test.mjs |
| 9 | App carries signaling only; separate-host temporary credentials | services/call-domain.mjs; compose.yaml; ops/calls.env.example |
| 10 | Identity, revocation and authority outage stop signaling | tests/call-integration.test.mjs |
| 11 | Blocking during a delayed request prevents late signaling | tests/call-integration.test.mjs |
| 12 | Ring expiry, client loss and service restart release locks | tests/call-integration.test.mjs |
| 13 | Voice camera exclusion, bounded video requests and capture cleanup | tests/call-media.test.mjs |
| 14 | Real browser peer connection receives generated audio and video both ways | call-voice-mobile.jpg; call-video-mobile.jpg |
| 15 | Mute, camera-off/on, hang-up and corrected local preview | call-video-mobile.jpg; two-browser QA |
| 16 | End-and-block closes both clients and disables the connection | call-block-mobile.jpg; two-browser QA |
| 17 | Own export excludes private signaling/session/relay data | tests/call-integration.test.mjs |
| 18 | Erasure clears bindings/locks, pseudonymizes metadata and denies resurrection | tests/erasure-integration.test.mjs |
| 19 | Phone layout at 325px and 390px CSS widths, no horizontal overflow; lazy call chunk | src/calls.css; call-video-mobile.jpg |
| 20 | Full regression, production build and normal disabled preview verified | npm test; npm run build; normal-preview checks |

The final full suite passes **93 tests**, including 13 new call-domain/integration/capture tests. Browser QA used two isolated fictional accounts and test-owned verification attestations. A separate Vite test alias generated silent audio and animated canvas video; no real camera or microphone was requested. The production build uses actual permission-bound capture and contains no synthetic media source. Both browsers reported received audio and decoded video frames over an actual direct peer connection. Tests with fictional TURN configuration cover credentials/policy only; they do not prove relay media works. The isolated fixture was stopped and removed after QA. The normal preview was rebuilt and refreshed: all eight API health endpoints and the web page responded, all five background workers remained running, and all six existing encryption keys were unchanged. Authenticated call capabilities reported mode=off with relay/direct disabled. Browser QA confirmed the disabled notice with Yoruba navigation and English fallback; the production bundle contains no synthetic fixture content. See [normal preview evidence](calls-disabled-preview.jpg).

![Mobile video call using generated test media](call-video-mobile.jpg)

The separately delivered [private voice-message module](PRIVATE-VOICE-MESSAGES.md) is now implementation-complete. The [conversation photo module](PRIVATE-CONVERSATION-PHOTOS.md) is now implementation-complete. Next defined module: notification preferences and delivery outbox. Other remaining communications work includes photo/file attachments, push/background delivery, translation/transcription, thread search/archive, native parity, independently reviewed encryption design and production operation.
