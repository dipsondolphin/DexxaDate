# Local preview health

Run `node scripts/diagnose-preview.mjs` after starting the built preview with `npm run start:local`. Use `--json` for an automation or shell script. Exit code 0 means every check passed, 1 means a check failed, and 2 means the command was called with unsupported arguments.

The command checks the eight API listeners on loopback ports 4100 through 4107, the built web shell and its JavaScript entry on port 4173, and a public read-only auth capability request through the web gateway. Requests have time and response-size limits. The report contains only check names, status, and heartbeat ages. It reads the six worker heartbeat rows from the preview’s SQLite files with read-only connections. It sends no credentials or requests to external services. [Node.js SQLite API](https://nodejs.org/download/release/v24.11.0/docs/api/sqlite.html)

| Worker | Maximum age |
| --- | --- |
| Account erasure, personal exports, identity | 60 seconds |
| Billing, notifications | 90 seconds |
| Profile video | 180 seconds |

| Result | What to inspect |
| --- | --- |
| `unreachable` or `invalid-response` | Confirm the local launcher is running, the process owns the expected port, and its startup log has no errors. |
| `invalid-web-shell` or `missing-web-entry` | Run `npm run build` from this checkout and rerun the check. |
| `missing-store`, `missing-heartbeat`, or `unreadable-heartbeat` | Check that the owning service opened the expected local database and that its worker has completed its first poll. |
| `unreadable-store` | Check permissions on the local database and any SQLite WAL and shared-memory files. [SQLite WAL guidance](https://www.sqlite.org/wal.html#read_only_databases) |
| `stale` | Check the named worker’s logs and owning service. The video window accounts for longer encode jobs. |
| `future-heartbeat` or `invalid-heartbeat` | Check the host clock and service logs. |

The diagnostic targets the standard local launcher layout. A fresh heartbeat indicates the service received a poll. Provider activation, individual job outcomes, and the date-safety sweep that shares the notification process still need their own operational checks.

Verified against the running local preview with all eight API listeners, the web shell, the web-to-auth path, and all six heartbeats healthy. Four automated tests cover healthy, degraded, malformed, and oversize responses, output redaction, and CLI argument handling.
