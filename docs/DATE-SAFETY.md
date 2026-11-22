# Date plans and trusted-contact check-ins

Members open **My account → Safety controls** to create a private plan or share it with one trusted contact. The contact needs a Solace account and opts in by generating a one-time code, then gives the code to the member directly. This follows the general practice of telling someone you trust where and when you plan to meet. [eSafety Commissioner guidance on online dating](https://www.esafety.gov.au/key-topics/staying-safe/online-dating)

The member chooses a title, an optional venue, a meet time, and a check-in deadline. The title and times are shared only after the member chooses a contact and consents. The venue needs a separate opt-in. The contact views the plan under **Shared with me**. Either person can end the pairing. The owner can stop sharing and keep the plan privately, or cancel it and clear the details. Blocking ends the pairing, and unblocking requires a new pairing.

Plans can start between one minute and seven days in the future. Check-ins can be due between five minutes and twelve hours after the planned start. The web form interprets times in the device time zone and the service stores UTC instants. The owner can record a check-in from the meet time until expiry. A late check-in still closes the plan and removes shared details.

The existing notification worker checks due plans in batches of twenty. It records overdue status and generic in-app notices in one database transaction. Restart and retry preserve the due time and avoid duplicate notices. Auth must confirm current account availability before sending overdue notices. In-app delivery depends on the service running and the contact opening the app. Emergency dispatch, live location, SMS and push remain separate work.

## Privacy and retention

- Enrollment codes carry 192 bits of randomness, expire after 20 minutes and work once. The server stores a hash. A new code replaces the previous one, and members can revoke it before use.
- Plan text and private contact labels use authenticated encryption. A date-safety key is derived by HKDF from the existing relationships media key with a separate purpose. Ciphertext is bound to its record, owner and purpose. Schedule timestamps and state metadata remain indexed for deadline processing.
- Only the signed-in owner and the current selected contact can retrieve shared details. Staff roles confer no additional access. Server access ends immediately on revocation, and open browser views refresh while visible. A previously viewed or saved copy may still exist.
- Check-in, cancellation and expiry clear plan text and schedule details. Expired data becomes inaccessible at the deadline and the worker clears it from active storage. A status record remains for up to 30 days. Export snapshots follow the existing export retention window.
- Personal exports include authored plans and own contact roles. Received plan text and code credentials are excluded. Existing export manifests from before this release can still be read. Account erasure removes the member’s plans, codes and pairings. A surviving account keeps its own plan with sharing removed.

## API

Routes below are under `/api/relationships`. All member routes require a current session. The current `noticeVersion` comes from `GET /date-safety`.

| Method and path | Behavior |
| --- | --- |
| GET `/date-safety` | Own plans, pairings and eligible shared plans |
| POST `/date-safety/codes` | Generate a code with `noticeVersion` and `consent: true` |
| DELETE `/date-safety/codes` | Revoke a pending code |
| POST `/date-safety/contacts/link` | Redeem `code` with a private `label`, `noticeVersion` and `consent: true` |
| DELETE `/date-safety/contacts/:id` | End a pairing as either participant |
| POST `/date-safety/plans` | Create from a client UUID `id`, `title`, optional `venue`, integer epoch milliseconds `startsAt` and `dueAt`, optional `contactId`, optional `shareVenue`, `noticeVersion` and `consent: true` |
| POST `/date-safety/plans/:id/check-in` | Record an owner check-in after the meet time |
| POST `/date-safety/plans/:id/stop-sharing` | End recipient access while keeping the owner's plan |
| POST `/date-safety/plans/:id/cancel` | Cancel and clear the owner's plan |

Retry a plan creation with the same UUID to retrieve its existing state. A new UUID creates a new plan. Members can have five contacts and support five other accounts. Plan creation allows three active plans and ten new plans per day. Code generation allows six per hour. The worker uses the scoped internal `/internal/date-safety/run` endpoint.

## Verification

The production web build and all 124 regression tests passed. The test suite covered code redemption races, audience restrictions, restart recovery, expiry, notification routing, account export and erasure. The existing voice encryption test now flips a bit to guarantee that its tampering fixture changes the ciphertext.

Browser QA used two fictional accounts at 360px and 390px. It exercised pairing, venue privacy, overdue notices and check-in completion. The normal preview loaded the module with nine healthy services, six workers and all nine original encryption keys preserved.

- [Plan owner view](date-safety-owner-mobile.png)
- [Trusted contact view](date-safety-contact-mobile.png)
