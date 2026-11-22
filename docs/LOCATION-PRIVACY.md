# Location consent and privacy

Open **My account → Privacy & data → Location privacy**. The checkbox authorizes one browser location request. Selecting **Preview my area** starts that request, subject to the browser’s own permission. The area preview stays in the open page until the member saves or discards it. [W3C Geolocation](https://www.w3.org/TR/geolocation/)

DexxaDate rounds latitude and longitude down to a 0.25° grid in the browser. The server accepts only grid cell identifiers. The member can see the area's bounds and expiry, replace it, or remove it. Each account holds one area, which becomes unreadable after 24 hours. Auth clears expired ciphertext at startup and every ten minutes while running. No background position checks run, and discovery, matches, staff tools, contacts and date plans receive no area data. Members can separately allow a one-time network comparison when saving. [Network risk review](NETWORK-RISK.md)

## API and storage

| Request | Behavior |
| --- | --- |
| `GET /api/auth/privacy/location` | Returns the caller’s current area, revision, notice version and permission to save |
| `PUT /api/auth/privacy/location` | Requires an active member session, current revision and notice version, `consent: true`, and bounded integer `latCell` and `lonCell` values |
| `DELETE /api/auth/privacy/location` | Clears the caller’s area and increments the revision, invalidating earlier previews |

Restricted members can review and clear their area through a privacy-only session. The active area uses authenticated encryption with an auth-only key derived from the existing `MFA_ENCRYPTION_KEY` and a dedicated derivation label. Preserve that root key with the database. If the key changes, a member can still remove an unreadable area or replace it with a new one. Use HTTPS outside localhost for browser location. The web servers scope geolocation to the app origin.

Save and remove events record the notice version and timestamp in account security activity and personal exports. The live area is available through the privacy panel. Export archives exclude grid cells so they cannot extend area retention. Account erasure deletes the location record and its audit events. The erasure fence blocks later writes for erased accounts.

## Verification and remaining work

The production web build and 128 regression tests passed. Automated coverage used fictional coordinates for rounding, save and removal, expiry, encrypted storage, account isolation, privacy-only access, export minimization, and account erasure. The local web preview showed the default-off control and enabled the preview button only after consent at a 390 px viewport. The device location request was left untriggered during browser QA. [Mobile preview](location-privacy-mobile.png)

Browser-provided coordinates can be inaccurate or manipulated. Device attestation remains future work.
