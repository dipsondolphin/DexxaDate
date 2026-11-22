# Daily member delivery order

Finish the day-to-day web and backend experience first. Continue infrastructure, administration and other work alongside it when independent. Move a dependency forward when it is needed to make a member feature work safely. Leave final Android parity, performance and release validation until the major backend and web work is complete.

| Order | Member flow | What still needs to be finished |
| --- | --- | --- |
| 1 | Payments and subscriptions | Confirm the three approved providers in merchant sandboxes and across the staging edge. Finish refund and dispute procedures, provider settlement reconciliation and self-service plan changes. Keep live charging off until merchant and release gates pass. |
| 2 | Referral rewards | Validate duplicate identity checks, member support and redemption controls before giving credits economic value. Keep the 80% core profile requirement and existing one-award rule. |
| 3 | Profiles and media | Verify production media protection, review operations and delivery. Keep the 30-second, 2 MB video cap and 90-day original cleanup. |
| 4 | Women-led relationships | Verified locally from discovery and interest through acceptance and first reply at phone width. Complete staging identity activation and abuse testing before enabling discovery for real members. |
| 5 | Messaging and calls | Local tests cover safe send retries, muted call recovery and blocking. Validate public-edge reconnects and the separate TURN relay on physical phones. |
| 6 | Account security | Validate recovery on a verified sender domain and add passkeys. Run production security review before public access. |
| 7 | Notifications | Validate optional email consent and delivery on staging. Add native push during final mobile parity and keep in-app alerts usable independently. |

## Latest verified daily member changes

- **Payments:** Each quote can open one checkout. An identical retry returns the existing checkout. The quote uses the configured country and provider availability and stays informational if checkout is unavailable. Membership shows the confirmed paid-through date. Older payment records can be paged and downloaded from both ordinary and restricted billing views. A record on hold shows “Under review.” Downloads are plain-text Solace payment records and do not replace provider or tax invoices. See [billing details](PAYMENTS-AND-BILLING.md).
- **Referrals:** Auth keeps undelivered signup attributions until the referral service acknowledges a bounded batch. The service reconciles them and revisits pending rewards without an invitee session. It checks that both accounts are active before awarding credits. A phone can use its native share sheet where available. Credits remain non-cash and spending stays off. See [referral details](PROFILES-AND-REFERRALS.md).
- **Notifications:** The bell uses a private counts-only endpoint, keeps the last confirmed count through transient failures and refreshes when the member returns or acknowledges an update. It does not fetch inbox messages to draw the badge.
- **Profiles:** The editor can open and focus the next missing core field and preview only the details currently selected for sharing. Changes apply when the member saves. Sensitive optional details stay outside the completion score.
- **Connections and messaging:** Phone-width testing verified that an interest notification opens the correct connection, the recipient can review shared details before accepting, and only the initiating woman can start the conversation. Her first message unlocks replies. See [connection journeys](CONNECTION-JOURNEYS.md).
- **Messaging and call reliability:** Lost send acknowledgements can reconcile from private history or retry the same send. Brief call interruptions pause outgoing media and resume only on fresh authorization. Two browsers exchanged direct synthetic audio, then a block closed the call and cleared the other participant’s displayed conversation. See [real-time messaging](REALTIME-MESSAGING.md) and [consent-based calls](CONSENT-BASED-CALLS.md).

- **Account security:** Password sign-in has a persistent per-address cooldown. Sign-out confirms retries without a duplicate audit event. A password reset can be confirmed after an interrupted response while preserving MFA. The browser uses the server-issued expiration for member sessions and MFA prompts. See [account security](ACCOUNT-SECURITY.md) and [recovery](EMAIL-RECOVERY.md).

- **Notification delivery:** The worker recovers saved receipts after interruption, including on the final send attempt. Quiet hours and unavailable permission checks leave send attempts intact. Provider retry delays survive restarts. [Notification delivery](NOTIFICATION-DELIVERY.md)

- **Staff billing:** Staff can find payment holds by checkout reference and see the payment and dispute timeline. Admins can export a date range of recorded payments after fresh MFA. [Billing reconciliation](PAYMENTS-AND-BILLING.md)

- **Referral fraud review:** Staff can hold and release rewards. Admins can reverse a held award with fresh MFA. Members see holds and separate debit entries in credit history. [Referral rewards](PROFILES-AND-REFERRALS.md)

- **Profile voice:** Members can submit one private recording up to 30 seconds, hear the compressed result and choose whether to share after review. Members can keep 10 profile photos and must share at least three approved photos to make the gallery visible. [Profile voice introductions](PROFILE-VOICE-INTRODUCTIONS.md) · [Profile photos](PRIVATE-PROFILE-PHOTOS.md)

The [first release](FIRST-RELEASE.md) prioritizes real account onboarding, verified discovery, the women-led conversation flow, and paid access. The next release step is validating account email, identity and checkout on a staging HTTPS endpoint. Member support intake moves to a later release.
