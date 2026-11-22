# Partner reservation inventory

In **Places → For partners → Reservation inventory**, a venue owner can see future slots, open eligible slots for reservations, stop new bookings, and see upcoming references and guest counts. Listings must be approved and published before a slot can open. Unpublishing or editing a listing closes its slots to new reservations. Existing confirmations remain in the booking history.

When partner booking is enabled, a member can reserve an open slot at the displayed price and receive a confirmation reference. Availability is checked in the same transaction as the reservation. Retry keys prevent duplicate reservations. Members can cancel their own future reservations, releasing capacity. The partner view omits member email addresses and account IDs. Payment is handled at the venue.

`HOSPITALITY_BOOKING_MODE=partner` enables this workflow on the hospitality service. The standard preview defaults to off, and each partner must open their own slots. Demo venues keep their labeled demo inventory. Use a fictional fixture to verify the enabled flow before deployment.
