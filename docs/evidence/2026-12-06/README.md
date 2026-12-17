# Recorded verification · 6 December 2026

Archived for the GitHub handoff on 17 December 2026. These are preserved results from the actual earlier runs, not fresh execution on the handoff date. No account password, merchant key, authentication token, raw identity data or member profile content is included.

| File | Meaning |
| --- | --- |
| [summary.json](summary.json) | 169 core / 120 backend tests, builds/audits and the missing acceptance inputs |
| [authenticated-lan.json](authenticated-lan.json) | Names and outcomes of all 26 controlled fictional-account checks across core and portal |
| [preview-deployment.json](preview-deployment.json) | Ubuntu release `ffdf8e1e22cb`, eleven HTTPS checks, encrypted restore result and independent certificate-verified health |
| [provider-preflight.json](provider-preflight.json) | Configuration-only states and missing field names; no credential values |
| [provenance.json](provenance.json) | Hashes of private source logs for an operator with access to them; raw logs are not published |

The core combined runner exited **2** for missing restored QA erasure evidence, public sandbox and provider setup. It reported no failed code checks. New preview deployment and the original core launch ledger are separate: eleven deployment checks passed, while core scenarios 2–9, 11 and 12 remain open.

The authenticated read burst was 32 requests/four clients, median 38.71 ms and p95 64.32 ms. The earlier preview's anonymous 48-request/eight-client burst was median 21.69 ms and p95 35.9 ms. These describe small LAN smoke workloads, not production concurrency. The isolated Ubuntu encrypted restore matched row counts and fingerprints across 52 tables; applying completed deletions to an older restored backup remains separate work.

Reproduce source checks using [the testing guide](../../TESTING-AND-VERIFICATION.md). Actual provider/inbox/phone/store/production acceptance requires the corresponding configured environment and participants. Re-audit dependency advisories at release time; a zero-advisory result recorded on Dec 6 is not a current security guarantee.
