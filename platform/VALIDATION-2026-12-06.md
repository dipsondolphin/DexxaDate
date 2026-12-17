# Local validation — 6 December 2026

- Backend TypeScript build and Prisma client generation: passed.
- Ten versioned PostgreSQL migrations: deployed to a disposable UTF-8 PostgreSQL database, then deployed again with no pending changes.
- Seed executed twice; SQL invariants passed.
- Backend Jest suite: **118 passed, 16 suites, zero skipped**. Includes fixture provider adapters, contact quotas/attempts, photo checks, confirmed-age restrictions, cost budgets, Nest authentication/roles, one-use encrypted handoff, and managed Stripe/Paddle entitlement renewal/cancellation/dispute behavior.
- Gateway/session/MFA/member-route regression batch: **8 passed, zero skipped**. Raw webhook bytes and RevenueCat provider authorization forwarding passed.
- Next.js production build and TypeScript: passed.
- Next.js local HTTP smoke: passed. Covered rendered entry/camera/ID pages, HttpOnly cookies, CSRF rejection, restricted camera scope, closed internal routes and logout.
- Existing native project TypeScript: passed. Native security-policy tests: **3 passed, zero skipped**.
- Production dependency audits: zero reported vulnerabilities for the backend, Next.js portal and native dependencies. The backend development toolchain still reports moderate advisories; no forced major-version upgrades were applied.

These are local automated results with fictional members and provider fixtures. They do not establish real OTP delivery, live camera completion, merchant approval, settled provider payments, signed public callback delivery, a device security review or a successful app-store release.

No production data was migrated and no new provider flags were enabled on the Ubuntu LAN server. The separate activation requirements are listed in [PHASES-6-10.md](PHASES-6-10.md#remaining-before-this-can-be-activated).
