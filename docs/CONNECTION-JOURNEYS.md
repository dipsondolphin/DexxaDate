# Discovery, consent and shared journeys

Implemented in the local web and native Android pilots. New accounts remain unverified: a real identity-verification provider is still required before public member discovery can launch. Test fixtures are restricted to isolated QA databases and never grant verification through a public route. AI remains inactive.

## Discover with privacy

`GET /api/profiles/discovery?city=Lagos&after=CURSOR` returns `items`, `nextCursor`, and the remaining daily discovery allowance. Candidate batches contain at most 20 profiles. A filtered batch can be empty and still have a cursor; clients offer the next batch. Membership limits are enforced by the gateway, including cursors when a quota truncates a page. Free allows 20 unique discoveries per UTC day and city search; supported additional filters require Plus or above.

Discovery excludes the viewer, same-gender accounts, hidden profiles, own passed suggestions and blocked connections. Live auth records determine verification and gender rather than a profile's cached badge. The public shape includes only name, bio, identity status and detail fields the owner explicitly shared.

Shared ground explains exact matching answers in relationship intention, values, interests and languages. It compares the viewer's own answers with the other member's shared answers. It never exposes unshared answers, compares sensitive details, invents a compatibility percentage or predicts relationship success.

| Method | Route | Behavior |
| --- | --- | --- |
| GET | `/api/profiles/me/discovery` | Own visibility and version |
| PUT | `/api/profiles/me/discovery` | `{visibility: "hidden" or "discoverable", version}`; stale version returns 409 |
| GET | `/api/profiles/me/passes` | Own hidden suggestions |
| POST | `/api/profiles/me/passes` | `{subject: accountId}` hides a suggestion from own discovery |
| DELETE | `/api/profiles/me/passes` | `{}` restores own suggestions; blocks remain |
| GET | `/api/relationships/connections/:id/profile` | Pending/accepted participants only; shared details and live identity status |

Hiding prevents new discovery and new interest requests. Existing connections retain access to shared details. A block or closed connection removes connection-profile access. Optional field sharing remains independent of discovery visibility.

## Women lead, both people choose

Women initiate interest toward verified men. The recipient accepts or declines; mutual acceptance precedes conversation. Only the initiating woman sends the first message. Both can reply after her first hello. Either participant retains reporting, blocking and final closure controls.

The signed-in web navigation separates Discover, Connections and Messages. Discovery confirms the recipient before sending an interest, then replaces the action with its status and a link to the connection. An incoming notification opens the exact connection even if it is older than the current list page. The recipient can view the shared profile and accept or decline from that card. An acceptance notification takes the woman to **Write the first hello**. The recipient's composer stays disabled until her first message arrives.

`GET /api/relationships/connections?view=member` lists 30 cards per page with an optional `before` cursor. `GET /api/relationships/connections/:id/overview` opens a participant-only card directly. Both show names only for available verified peers. `POST /api/relationships/connections/interest-status` accepts up to 40 member IDs and returns only the verified woman's own outgoing interests. The original connection list remains available to existing clients. Retrying an already accepted request as its recipient returns the existing decision without a second notification. Closing or blocking still prevents another interaction.

`GET /api/relationships/connections/:id/progression` returns the current stage, pending proposal, paused flag, version, permitted actions, stage definitions and the latest 50 events. `POST` accepts an action and current integer version. Every action rechecks participant access and connection state inside the database transaction. Stale or concurrent writes return 409.

Stages are sequential: getting to know each other → planning a first meeting → seeing where this goes → an intentional commitment. These are voluntary shared milestones, not forecasts or obligations.

- `propose` with the next `stage`: initiating woman only, after her first message; unavailable while paused or another proposal is pending.
- `accept` or `decline`: recipient only, for the current proposal. Acceptance advances one stage; declining leaves the stage unchanged.
- `cancel`: initiating woman withdraws a proposal.
- `pause` / `resume`: initiating woman controls conversation pacing. Pausing clears a pending proposal and prevents both participants from sending. History and safety controls remain available.

Stage changes, event history and generic recipient notifications commit together. Notices include no profile details or conversation text. Pausing returns 409 for attempted sends; it does not close or erase a conversation. An accepted connection's journey can be opened from Connections or its conversation on web and Android.

## Native account additions

Android 0.2.0 includes signed-in discovery, shared member details, incoming/outgoing connections, milestone journeys, discovery privacy, invitation credits, in-app notifications, membership usage/quotes and private support tickets. Country selection uses the existing 249 country/territory catalogue. Quotes remain USD, with a dated local estimate when rates are available. They never charge or activate membership. Credits remain noncash and nonredeemable. Support submission does not dispatch emergency assistance or external messages.

Focused private-resource requests cancel superseded loads and avoid polling while inactive, unfocused or locally locked. Existing capture restrictions and the background privacy cover remain enabled.

## Verification and limits

The latest phone-width web walkthrough used two isolated fictional accounts at 390 CSS pixels. It verified discovery, interest confirmation, the incoming notification, private profile sharing, acceptance, the woman's first message, and the recipient's reply unlocking after delivery. The compose screens showed no horizontal overflow. Integration coverage also checks that strangers cannot load connection cards, repeated acceptance does not notify twice, and blocking removes access. This test did not activate the identity provider or run on Android hardware.

The 39-test platform suite passes, including privacy exclusions, filtered pagination, quota truncation, live verification revocation, women-first initiation, participant boundaries, concurrent versions, paused sends, notifications and restart durability. The native TypeScript check, three native policy tests, Android release compilation and release lint pass.

Web-to-Android UI QA used fictional, isolated accounts: woman initiates; man views only shared details and accepts; his composer stays disabled before her hello; web sends her first message; Android replies, accepts the proposed milestone, respects pause while preserving history, and replies after resume. Android also shows the 80%-qualified invitation award, acknowledges private notifications, prepares a USD quote with a dated euro estimate for Germany, and records a private fictional support request. No real identity documents, people, payments or emergency services participated.

Still required: provider-backed verification, real-time transport and push, media moderation, production-scale matching/abuse handling, native localization, physical-device performance/accessibility/security validation, and the remaining enterprise scope. This increment does not sign off an entire platform area.
