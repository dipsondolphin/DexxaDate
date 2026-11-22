# Solace Places and hospitality partners

Solace Places introduces city-based meeting places and relationship experiences: restaurants/eateries, cafés, lounges, hotels, bars/rooftops, holidays/retreats, travel experiences and activities/classes. The directory can be filtered by city and category. Venue pages show amenities, an illustrative per-person USD price, local-currency estimates and timed availability.

## Current booking implementation

Eight fictional venues have visibly labelled demo availability. Signed-in accounts can reserve demo inventory, see a reference and their reservation history, and cancel to release capacity. The server rechecks availability transactionally, uses a unique account/idempotency key, rejects reused keys with changed requests, and prevents concurrent requests from exceeding guest capacity. Prices are taken from server-owned inventory. Customers can only read or cancel their own reservations.

Demo confirmations use the `demo_reserved` status. The gated partner flow uses `confirmed` for a reservation against inventory the owner opened. The preview keeps partner reservations off. Current demo schedules cover the next seven days when the service starts. [Reservation inventory](RESERVATION-INVENTORY.md)

## Partner workflow

Authenticated accounts can submit a private business application, create up to three listings, and add non-overlapping future availability. An authorized administrator reviews a venue submission before the owner can publish it. Paid partner subscriptions and sponsored placement remain separate. [Partner listing review](PARTNER-LISTING-REVIEW.md)

Three illustrative subscription options are defined in `shared/hospitality-catalog.json`:

| Plan | Illustrative USD/month | Intended reviewed listings | Illustrative future commission |
| --- | ---: | ---: | ---: |
| Directory | $19 | 1 | 8% |
| Venue Plus | $49 | 5 | 5% |
| Hospitality Pro | $99 | 20 | 3% |

Annual quote support uses nine monthly prices. Quotes are computed server-side and saved with `provider_not_connected`; they do not activate subscriptions or publish listings. The current three-draft cap is a pilot onboarding limit, not an activated paid entitlement. Sponsored placements must be explicitly labelled. Future commercial products include date packages, hotel stays, curated holidays, experience tickets, seasonal offers, multi-city portfolios and human concierge partnerships; their fulfilment is not active.

## API and isolation

Hospitality owns an independent database and process on 4107. Public reads are `GET /api/hospitality/catalog`, `/venues` and `/venues/:id/availability`. Authenticated routes include `/bookings`, `/bookings/:id/cancel`, `/partners/me`, `/partners/application`, `/partners/checkout-intents`, `/partners/venues`, `/partners/venues/:id` and `/partners/venues/:id/slots`.

Inventory, reservations, applications, drafts and partner quotes are stored separately from relationship messages and safety reports. Administrator review requires the current staff role and an authenticator-confirmed session.

## Before production activation

Production activation still needs verified business onboarding, partner subscription entitlements, confirmation delivery, price and tax policies, disputes, supplier contracts, production fraud controls and retention policies. Accommodation room-night inventory and travel fulfilment require dedicated adapters.

Tests cover simultaneous capacity requests, idempotent booking retries, cancellation/released capacity, reservation ownership, private drafts, forbidden publication fields, overlapping availability and server-priced inactive subscription quotes.
