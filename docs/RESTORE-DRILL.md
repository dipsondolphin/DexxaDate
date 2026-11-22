# SQLite restore drill

The verifier compares every application table's row count against the source snapshot and checks declared foreign keys. It removes each restored database after checking it. The report records status and elapsed verification time without recording member data or table counts.

On 22 November 2026 all seven local preview databases passed from temporary SQLite backups, including profile and message stores. Verification took 141 ms on the development machine. Each backup was taken independently. Recovery of the Ubuntu deployment, its encryption keys and cross-service consistency still needs a coordinated staging exercise.

Run `node scripts/restore-drill.mjs --fixture` to generate and verify seven fictional database snapshots. Run `node scripts/restore-drill.mjs --from <backup-directory>` to verify a supplied set. The directory must contain the service databases under their standard names. The verifier uses SQLite backup to restore a copy in a new temporary directory, runs a quick integrity check, checks for each service’s expected table, reports status only, then removes its temporary files. [SQLite backup API](https://sqlite.org/backup.html)

Take the seven service snapshots from a consistent maintenance window. Preserve the matching encryption keys separately and rehearse starting the restored stack in an isolated environment before production cutover. The drill checks SQLite integrity and expected schema. Application-level reconciliation, actual key recovery, data-loss objectives, restore-time measurement and post-restore erasure replay require a deployment exercise.
