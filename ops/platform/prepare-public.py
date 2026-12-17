#!/usr/bin/env python3
"""Render a fresh stage's private configuration while keeping live checkout locked."""
import argparse
import json
import os
import pathlib
import re
import tempfile

from prepare import env_text, parse_env, prepare_platform, private_dir


def valid_host(host):
    return (
        len(host) <= 253 and re.fullmatch(
            r"(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{1,62}", host
        )
        and not host.endswith((".local", ".test", ".internal", ".invalid", ".example"))
    )


def private_input(path):
    if path.is_symlink() or not path.is_file():
        raise ValueError("Expected private input file " + path.name)
    if os.name != "nt" and path.stat().st_mode & 0o077:
        raise ValueError("Use mode 600 for " + path.name)
    return parse_env(path)


def replace_env(path, fields, mode):
    if path.is_symlink():
        raise ValueError("Configuration cannot be a symlink")
    fd, temp = tempfile.mkstemp(prefix=".env-", dir=path.parent, text=True)
    try:
        with os.fdopen(fd, "w", encoding="utf-8", newline="\n") as output:
            if "CUTOVER_SUBSCRIPTION_SKUS" in fields:
                skus = json.dumps(json.loads(fields["CUTOVER_SUBSCRIPTION_SKUS"]), separators=(",", ":"))
                if "'" in skus:
                    raise ValueError("Invalid subscription SKU mapping")
                output.write("CUTOVER_SUBSCRIPTION_SKUS='" + skus + "'\n")
            output.write(env_text({key: value for key, value in fields.items() if key != "CUTOVER_SUBSCRIPTION_SKUS"}))
        if os.name == "nt" and path.exists():
            os.chmod(path, 0o600)
        os.replace(temp, path)
        os.chmod(path, mode)
    finally:
        if os.path.exists(temp):
            os.unlink(temp)


def prepare_public(config, stage, app, portal, release):
    if stage not in ("sandbox", "production") or not re.fullmatch(r"[a-f0-9]{40}", release):
        raise ValueError("Provide the stage and full Git revision")
    if not valid_host(app) or not valid_host(portal) or app == portal:
        raise ValueError("Use two distinct public DNS hostnames")
    private_dir(config)
    core = private_input(config / "core.env")
    providers = private_input(config / "providers.env")
    peer_providers = {}
    if config.name == stage:
        peer_stage = "production" if stage == "sandbox" else "sandbox"
        peer_file = config.parent / peer_stage / "providers.env"
        if peer_file.exists() or peer_file.is_symlink():
            peer_providers = private_input(peer_file)
    signing_key = core.get("TOKEN_SECRET", "")
    if len(signing_key) < 48:
        raise ValueError("Create the stage's core environment with the Ubuntu bootstrap")
    target_core = config / "core-public.env"
    if target_core.is_symlink():
        raise ValueError("Core configuration cannot be a symlink")
    if target_core.exists():
        saved = private_input(target_core)
        if saved.get("CORE_FINANCIAL_MODE") != "frozen" or saved.get("SOLACE_HOST") != app:
            raise ValueError("This stage is already active or has a different member origin")
    mode = "test" if stage == "sandbox" else "live"
    app_origin, portal_origin = "https://" + app, "https://" + portal
    missing = []

    def selected(patterns, *, separate=()):
        absent = []
        for key, pattern in patterns.items():
            value = providers.get(key, "")
            if not re.fullmatch(pattern, value) or (key in separate and value == peer_providers.get(key)):
                absent.append(key)
        missing.extend(absent)
        return {key: providers[key] for key in patterns} if not absent else {}

    paystack = selected({
        "PAYSTACK_SECRET_KEY": rf"sk_{mode}_[A-Za-z0-9]{{12,}}",
        "PAYSTACK_WEBHOOK_SECRET": r"whsec_[A-Za-z0-9_-]{12,}",
    }, separate=("PAYSTACK_WEBHOOK_SECRET",))
    flutterwave = selected({
        "FLUTTERWAVE_SECRET_KEY": r"FLWSECK_TEST-[A-Za-z0-9_-]{12,}" if mode == "test" else r"FLWSECK-(?!TEST)[A-Za-z0-9_-]{12,}",
        "FLUTTERWAVE_WEBHOOK_HASH": r"[A-Za-z0-9_-]{24,128}",
    }, separate=("FLUTTERWAVE_WEBHOOK_HASH",))
    mail = selected({
        "RESEND_API_KEY": r"re_[A-Za-z0-9_-]+",
        "AUTH_EMAIL_FROM": r"[A-Za-z0-9_.+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}",
    })
    identity = selected({
        "IDENTITY_COUNTRIES": r"[A-Z]{2}(?:,[A-Z]{2})*",
        "STRIPE_IDENTITY_SECRET_KEY": rf"rk_{mode}_[A-Za-z0-9]{{12,}}",
        "STRIPE_IDENTITY_WEBHOOK_SECRET": r"whsec_[A-Za-z0-9_-]{12,}",
    })

    project = "dexxa-" + stage
    ingress = project + "-portal-ingress"
    subnet = "172.30.241" if stage == "sandbox" else "172.30.242"
    platform_dir = config / "platform"
    prepare_platform(platform_dir, signing_key, portal_origin)
    runtime = parse_env(platform_dir / "platform.env")
    website = parse_env(platform_dir / "portal.env")
    for key in ("STRIPE_SECRET_KEY", "PADDLE_SECRET_KEY", "PAYSTACK_SECRET_KEY", "PAYSTACK_WEBHOOK_SECRET",
                "FLUTTERWAVE_SECRET_KEY", "FLUTTERWAVE_WEBHOOK_HASH"):
        runtime.pop(key, None)
    environment = "SANDBOX" if mode == "test" else "LIVE"
    runtime.update({
        "BILLING_ENVIRONMENT": environment, "TRUST_ENVIRONMENT": environment,
        "TRUST_PROXY_ADDRESSES": subnet + ".10", "CUTOVER_REQUIRE_ACTIVE": "true",
        "CUTOVER_SUBSCRIPTION_SKUS": runtime.get("CUTOVER_SUBSCRIPTION_SKUS", "{}"),
        "PAYSTACK_API_ORIGIN": "https://api.paystack.co", "PAYSTACK_CHECKOUT_ORIGIN": "https://checkout.paystack.com",
        "PAYSTACK_CALLBACK_URL": portal_origin + "/?view=membership",
        "FLUTTERWAVE_API_ORIGIN": "https://api.flutterwave.com",
        "FLUTTERWAVE_CALLBACK_URL": portal_origin + "/?view=membership",
        "FLUTTERWAVE_ENABLED": str(bool(flutterwave)).lower(), "STRIPE_ENABLED": "false",
        "PADDLE_ENABLED": "false", "REVENUECAT_ENABLED": "false",
        **paystack, **flutterwave,
    })
    website["APP_PUBLIC_ORIGIN"] = portal_origin
    core.update({
        "SOLACE_HOST": app, "DEXXA_BILLING_HOST": portal, "DEXXA_PORTAL_NETWORK": ingress,
        "AUTH_PUBLIC_URL": app_origin, "AUTH_EMAIL_MODE": "resend" if mail else "disabled",
        "IDENTITY_PUBLIC_URL": app_origin, "IDENTITY_MODE": mode if identity else "off",
        "IDENTITY_LIVE_ENABLED": str(bool(identity) and mode == "live").lower(),
        "BILLING_MODE": "off", "BILLING_LIVE_ENABLED": "false",
        "CORE_FINANCIAL_MODE": "frozen", "CORE_BILLING_PORTAL_URL": portal_origin,
        "PLATFORM_ENABLED": "true", "PLATFORM_PRIVACY_ENABLED": "true",
        "PLATFORM_API_URL": "http://platform-core-api:4202", "PLATFORM_HTTP_SERVICE_HOSTS": "platform-core-api",
        **mail, **identity,
    })
    replace_env(platform_dir / "platform.env", runtime, 0o444)
    replace_env(platform_dir / "portal.env", website, 0o444)
    replace_env(target_core, core, 0o600)
    replace_env(platform_dir / "compose.env", {
        "PLATFORM_CONFIG_DIR": str(platform_dir.resolve()), "PLATFORM_RELEASE": release,
        "PLATFORM_LAN_HOST": "127.0.0.1", "CORE_SERVICES_NETWORK": project + "-core_services",
        "PLATFORM_PRIVATE_SUBNET": subnet + ".0/24", "PLATFORM_PORTAL_PRIVATE_IP": subnet + ".10",
        "DEXXA_PORTAL_NETWORK": ingress,
    }, 0o600)
    return {"stage": stage, "app": app_origin, "portal": portal_origin, "missingProviderFields": missing}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--config-dir", required=True, type=pathlib.Path)
    parser.add_argument("--stage", required=True, choices=("sandbox", "production"))
    parser.add_argument("--app", required=True)
    parser.add_argument("--portal", required=True)
    parser.add_argument("--release", required=True)
    args = parser.parse_args()
    try:
        print(json.dumps(prepare_public(args.config_dir, args.stage, args.app, args.portal, args.release)))
    except (OSError, ValueError) as error:
        raise SystemExit(str(error))
