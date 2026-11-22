# Web release checks

For the core member launch, use the [first-release checklist](FIRST-RELEASE.md). The checks below also cover the broader sample experience.

The production web build loads Places and member discovery when those views open. The initial JavaScript bundle measured about 134 kB gzip after the split, compared with about 146 kB before it. These are asset sizes from the build, separate from real-device load times.

The local preview and nginx set a content security policy, deny framing and scope geolocation to the app origin. The HTML revalidates, while nginx caches hashed assets. Private API responses and media use no-store behavior. The release checks include the production build, the regression suite, the preview service and worker diagnostic, and a 390-pixel browser walkthrough of Support, Notifications, and date planning. [Mobile support preview](support-help-mobile.png)

The standard preview keeps provider-dependent features and partner booking and events off. Run the [production provider preflight](PROVIDER-PREFLIGHT.md) against the intended deployment settings before staging activation. Staging provider validation, public TLS, production load tests, recovery rehearsal with deployed keys and independent security review remain release gates.
