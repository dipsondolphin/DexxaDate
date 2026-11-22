# Partner listing review

In **Places → For partners**, submit a private venue draft for review. The listing panel shows its current status and reviewer feedback. After approval, the partner can publish or unpublish the listing. An edit returns an approved or published listing to a private draft for another review.

In **Places → Review listings**, authenticator-confirmed Admins and Global Admins can approve a submission or request changes with feedback. Staff cannot decide their own listing. Each action requires the current listing version. Status and audit history are written in the same transaction.

Public Places includes only approved listings that a partner explicitly published, alongside clearly marked demo venues. Where booking is enabled, partners can open reviewed venues’ slots explicitly. Partner payments remain a separate integration. [Reservation inventory](RESERVATION-INVENTORY.md)

| Request | Behavior |
| --- | --- |
| `POST /api/hospitality/partners/venues/:id/review` | Owner submit, withdraw, publish or unpublish |
| `GET /api/hospitality/staff/venues` | Paginated queue by review status |
| `PATCH /api/hospitality/staff/venues/:id` | Approve or request changes, with a listing version and feedback |

The owner’s export includes current feedback. Account erasure clears their review records and removes reviewer identifiers from audit events where the venue belongs to another partner.
