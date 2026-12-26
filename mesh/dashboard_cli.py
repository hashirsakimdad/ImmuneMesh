"""Start the persistent local operator console with an ephemeral admin token."""
import argparse
import os
import secrets
from pathlib import Path

from .server import main
from .preflight import configuration
from .protocol import StorageUnavailable


if __name__ == "__main__":
    if os.name == "posix":
        os.umask(0o077)
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--postgres", action="store_true", help="Use the local IMMUNEMESH_POSTGRES_DSN")
    args = parser.parse_args()
    dsn = None
    if args.postgres:
        dsn = os.environ.get("IMMUNEMESH_POSTGRES_DSN")
        if not dsn or os.environ.get("IMMUNEMESH_DB"):
            parser.error("Set IMMUNEMESH_POSTGRES_DSN and unset IMMUNEMESH_DB for PostgreSQL")
    else:
        os.environ["IMMUNEMESH_DB"] = os.environ.get("IMMUNEMESH_DB") or str(Path.home() / ".immunemesh" / "registry.sqlite3")
    os.environ.setdefault("IMMUNEMESH_MFA_KEY_FILE", str(Path.home() / ".immunemesh" / "mfa.key"))
    os.environ.setdefault("IMMUNEMESH_PORT", "8767")
    os.environ.setdefault("IMMUNEMESH_ADMIN_TOKEN", secrets.token_hex(32))
    try:
        db,key=configuration(os.environ,args.postgres)
        if db is not None:
            os.environ["IMMUNEMESH_DB"]=str(db)
        os.environ["IMMUNEMESH_MFA_KEY_FILE"]=str(key)
    except (ValueError,OSError) as exc:
        parser.error(str(exc))
    print("ImmuneMesh operator console — Stage 10 RC2")
    print("Open the local console URL printed below.")
    if os.environ["IMMUNEMESH_PORT"] != "8767":
        print("The optional browser handoff requires port 8767.")
    print("Local operator token (paste into console; keep private):")
    print(os.environ["IMMUNEMESH_ADMIN_TOKEN"], flush=True)
    try:
        main(postgres_dsn=dsn)
    except (StorageUnavailable, ValueError) as exc:
        parser.exit(1, f"Startup failed. {exc}\n")
