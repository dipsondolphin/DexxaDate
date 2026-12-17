"""Send one operator-requested staging test using a verified Resend sender."""

import getpass
import http.client
import json
import os
import sys
from datetime import datetime, timezone


def main():
    if not sys.stdin.isatty():
        sys.exit("Run this from your Ubuntu terminal so the key can be hidden.")
    sender = input("Verified Resend sender email: ").strip()
    if sender.count("@") != 1 or any(c.isspace() for c in sender):
        sys.exit("Enter a verified sender email address.")
    recipient = os.environ.get("DEXXADATE_TEST_RECEIVER", "").strip()
    if not recipient:
        recipient = input("Controlled test receiver email: ").strip()
    if len(recipient) > 254 or recipient.count("@") != 1 or any(c.isspace() for c in recipient):
        sys.exit("Enter a controlled receiver email address.")
    key = getpass.getpass("Resend sending key (hidden): ").strip()
    if not key or not key.isascii() or not key.isprintable():
        sys.exit("A sending key is required.")

    day = datetime.now(timezone.utc).date().isoformat()
    body = json.dumps({
        "from": sender,
        "to": [recipient],
        "subject": f"DexxaDate staging alert test | {day}",
        "text": "This is a scheduled test of operator email delivery. "
                "Please confirm receipt in the DexxaDate release chat.",
    })
    connection = http.client.HTTPSConnection("api.resend.com", timeout=15)
    try:
        connection.request("POST", "/emails", body, {
            "Authorization": "Bearer " + key,
            "Content-Type": "application/json",
            "User-Agent": "DexxaDate-Staging/1",
            "Idempotency-Key": f"dexxadate-operator-rehearsal/{recipient}/{day}",
        })
        response = connection.getresponse()
        if not 200 <= response.status < 300:
            sys.exit(f"Provider returned HTTP {response.status}. Check the sender and key before retrying.")
        message_id = json.loads(response.read()).get("id")
        if not message_id:
            sys.exit("Provider response had no message ID. Check the provider delivery log.")
        print(f"Provider accepted the test email. Message ID: {message_id}")
    except (OSError, http.client.HTTPException, ValueError):
        sys.exit("Delivery status unknown. Check the provider delivery log before retrying.")
    finally:
        connection.close()


if __name__ == "__main__":
    main()
