# Private support conversations

In **My account → Support**, open a request and select **Open conversation** to read its history or send a follow-up. Staff can reply from **Staff workspace → Support inbox**. The conversation shows the original request, sender sides, timestamps, and earlier pages. A resolved request remains readable. Staff can reopen it in the status form before continuing the thread.

Ticket owners can read and write their own conversations. Global Admins, Admins, and Support staff need an authenticator-confirmed session. A Support reviewer can respond to unassigned tickets or tickets assigned to them. Assignment, status changes, and internal notes retain their separate staff controls. Reply notifications contain a generic message that directs recipients to Support. Assigned staff get a private in-app notice when the member replies.

## API and retention

| Request | Behavior |
| --- | --- |
| `GET /api/relationships/support/tickets/:id/messages` | View an owned ticket and its latest 25 replies |
| `GET /api/relationships/staff/tickets/:id/messages` | View the same conversation with current staff authorization and an audited read |
| `POST` to either messages route | Send a private reply using `body`, the ticket `version`, and a UUID v4 `requestId` |

Pass `?before=CURSOR` to load older replies. Each page displays replies in chronological order by insertion. The original request stays in the ticket. The member response returns sender side and timestamp, with staff identity, assignment, and internal notes omitted. Retrying an accepted request ID with the same reply returns the existing message. A stale version or a changed retry returns HTTP 409. Up to five new replies per ticket and sender side are accepted per minute.

The migration imports the latest staff reply from each existing ticket. Earlier replies that were overwritten under the previous model are unavailable. The legacy staff update route still accepts a reply alongside a status change and records a changed non-empty reply in the conversation. Staff audit events record thread access and staff reply actions without duplicating the reply body in the audit note. Personal exports include owned conversation messages, and account erasure removes the thread.

## Verification and next scope

The production web build and focused integration tests cover the migration, private member and staff access, authenticator and assignment restrictions, duplicate retries, stale updates, closure and reopening, pagination, and restart persistence. The responsive web conversation uses the existing account layout with mobile-first controls.

The web uses `POST /api/relationships/support/tickets/search` and `POST /api/relationships/staff/tickets/search` for private, cursor-based ticket search. Both support category, status and subject or reference search. Staff can also filter by assignment and priority. Search stays in the request body. Legacy list endpoints remain available.
