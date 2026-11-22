# Support queue and request history

Open **My account → Support** to find your own requests by subject or reference and filter by category or status. In **Staff workspace → Support inbox**, eligible staff can also filter by priority, assignment, or escalation. Use **Load older requests** to see the next page and **Open conversation** to read the original message and replies.

The queue displays brief ticket summaries. Search examines the subject and reference only. Conversation text and staff notes stay out of the summary and the search index. Search terms travel in a private JSON request and are omitted from staff audit records.

## API

| Request | Access |
| --- | --- |
| `POST /api/relationships/support/tickets/search` | Signed-in owner’s ticket history |
| `POST /api/relationships/staff/tickets/search` | Authenticator-confirmed Global Admin, Admin, or Support session |

Send any of `q`, `status`, `category`, and `before`. The staff route also accepts `assignment` and `priority`. Status values are `all`, `open`, `in_progress`, and `resolved`. Assignment values are `all`, `mine`, `unassigned`, and `escalated`. Each page returns up to 25 summaries and a signed `nextCursor` scoped to the actor, workspace, and applied filters. Pass it as `before` with the same filters. A stale cursor requires a refreshed list.

Pages sort by the ticket’s creation time and ID. A reply, routing change, or status update does not move the ticket’s position within that ordering. A refresh shows newly created requests. The legacy ticket list routes retain their existing response shapes for older clients.

## Verification

The production build and focused integration suite cover ownership and staff privileges, private projections, Unicode subject searches, input limits, cursor tampering and scope, and stable pagination while tickets change.
