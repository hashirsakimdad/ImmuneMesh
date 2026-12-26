"""Start the persistent local operator console with an ephemeral admin token."""
import os
import secrets
from pathlib import Path

from .server import main


if __name__ == "__main__":
    if os.name == "posix":
        os.umask(0o077)
    os.environ["IMMUNEMESH_DB"] = os.environ.get("IMMUNEMESH_DB") or str(Path.home() / ".immunemesh" / "registry.sqlite3")
    os.environ.setdefault("IMMUNEMESH_PORT", "8767")
    os.environ.setdefault("IMMUNEMESH_ADMIN_TOKEN", secrets.token_hex(32))
    print("ImmuneMesh operator console — Stage 8 local release candidate")
    print("Open the local console URL printed below.")
    if os.environ["IMMUNEMESH_PORT"] != "8767":
        print("The optional browser handoff requires port 8767.")
    print("Local operator token (paste into console; keep private):")
    print(os.environ["IMMUNEMESH_ADMIN_TOKEN"], flush=True)
    main()
