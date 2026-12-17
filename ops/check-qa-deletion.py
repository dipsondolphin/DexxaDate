"""Read the fictional LAN deletion status without changing accounts or backups."""
import json
import sqlite3
import subprocess
from contextlib import closing
from pathlib import Path

REQUEST = "952b8894-37be-4492-817e-117881016989"
STORES = ("auth", "profiles", "relationships", "referrals", "membership", "hospitality")


def database(store):
    mount = subprocess.check_output(
        ["docker", "inspect", "--format",
         '{{range .Mounts}}{{if eq .Destination "/data"}}{{.Source}}{{end}}{{end}}',
         f"solace-lan-{store}-1"], text=True
    ).strip()
    if not Path(mount).is_absolute():
        raise ValueError(f"Missing data volume for {store}")
    file = (Path(mount) / f"{store}.sqlite").resolve(strict=True)
    return closing(sqlite3.connect(file.as_uri() + "?mode=ro", uri=True, timeout=3))


def main():
    with database("auth") as auth, database("relationships") as relationships:
        row = auth.execute(
            "SELECT r.status,j.id,j.status,j.receipts FROM privacy_deletion_requests r "
            "LEFT JOIN privacy_erasure_jobs j ON r.id=j.request_id WHERE r.id=?", (REQUEST,)
        ).fetchone()
        admins = relationships.execute(
            "SELECT account FROM staff_members WHERE role='global_admin'"
        )
        enrolled = sum(bool(auth.execute(
            "SELECT 1 FROM mfa_factors WHERE account=? AND enabled=1", (account,)
        ).fetchone()) for account, in admins)
    print("Global Admin accounts with an enrolled authenticator:", enrolled)
    if not row:
        raise SystemExit("Fictional request was not found on this deployment.")
    status, job, worker_status, raw = row
    print("Fictional deletion request:", REQUEST, "| status:", status)
    if not job:
        print("No erasure job recorded yet.")
        return
    print("Erasure job:", job, "| status:", worker_status)
    receipts = json.loads(raw or "{}")
    confirmed = 0
    for store in STORES:
        receipt = receipts.get(store, {})
        with database(store) as db:
            present = db.execute(
                "SELECT 1 FROM privacy_erasure_receipts WHERE job_id=? AND account_hash=?",
                (job, receipt.get("accountHash"))
            ).fetchone()
        if present and receipt.get("erased") is True and receipt.get("job") == job:
            confirmed += 1
    print("Matching store receipts:", confirmed, "of", len(STORES))


if __name__ == "__main__":
    main()
