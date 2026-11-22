# Paid discovery saved searches

In member discovery, fill one or more filters and open **Saved searches** to name the current search. Active Plus, Gold and Elite members can save up to eight searches and run them again through the regular discovery route. A search stores the chosen filters, so rerunning it applies current visibility, safety, verification and daily discovery allowance rules. Search results are generated each time.

The membership service uses current paid entitlement for every save. A member whose plan expired can view the names and remove their searches. Search records are private to their owner and included in account exports and erasure.

| Route | Behavior |
| --- | --- |
| `GET /api/membership/saved-searches` | Returns the owner’s searches, current availability and maximum count |
| `PUT /api/membership/saved-searches/:id` | Saves a named search with validated filters and a member-generated UUID |
| `DELETE /api/membership/saved-searches/:id` | Removes an owned search |

The membership integration test verifies Free and paid access, plan expiry, search validation, repeated saves, owner isolation, export and the eight-search cap. Payments remain in their configured mode.
