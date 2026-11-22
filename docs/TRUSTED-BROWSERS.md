# Remembered browsers and session controls

In **My account → Account security**, an account holder signed in with authenticator MFA can remember a browser. Enrollment requires a label, explicit consent, the current password, and a fresh authenticator code. The browser is remembered for 30 days. Each subsequent sign-in follows the account’s normal password and MFA requirements.

The panel shows each remembered browser’s label, most recent recognition, expiry, and active session count. Security activity records recognized and unrecognized sign-ins for accounts with remembered browsers. Forgetting a browser revokes its active linked sessions and clears its marker when the browser presents it. The interface returns to sign-in if the current session was revoked.

The auth service stores a hash of a randomly generated browser marker. The browser receives a host-only, Secure, HttpOnly cookie with SameSite set to Strict. The proxy forwards that cookie only on the relevant auth routes. A credential version change invalidates the marker. The account data export includes active browser labels and dates, and account erasure removes the browser records. [HTTP cookie specification](https://httpwg.org/http-extensions/draft-ietf-httpbis-rfc6265bis.html)

| Account route | Behavior |
| --- | --- |
| `GET /api/auth/devices` | List remembered browsers for the current account |
| `POST /api/auth/devices` | Enroll with `label`, `password`, `code`, and `consent: true` |
| `DELETE /api/auth/devices/:id` | Forget an owned browser and revoke its linked sessions |

The production build and 126 regression tests passed. At a 390-pixel viewport, browser QA exercised enrollment, marker recognition, the next sign-in’s MFA prompt, and sign-out after forgetting the browser. The regular local preview loaded the migration and displayed the panel in Account security. Nine services and six workers were running after startup, and all nine existing key fingerprints matched. [Mobile sign-out result](trusted-browser-signout-mobile.png)

Device and location controls also include [location consent and privacy](LOCATION-PRIVACY.md). Network reputation and device integrity checks are tracked separately.
