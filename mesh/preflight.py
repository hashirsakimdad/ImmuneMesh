"""Read-only checks for a stopped local dashboard. Never display secrets or DSNs."""
import argparse
from contextlib import closing
from importlib import metadata
import json
import os
from pathlib import Path
import sqlite3
import stat
import sys

from .maintenance import _read, inspect
from .mfa import Vault, read_key
from .protocol import StorageUnavailable, matches
from .registry import SCHEMA_VERSION


def dependencies(postgres):
    if sys.version_info < (3,12):
        raise ValueError("Python 3.12 or later is required")
    if not all(hasattr(sqlite3.Connection,name) for name in ("serialize","deserialize")):
        raise ValueError("SQLite serialization support is required for recovery")
    root=Path(__file__).resolve().parents[1]
    files=["requirements-mesh.txt"]
    if postgres:
        files.append("requirements-postgres.txt")
    for file in files:
        for line in (root/file).read_text().splitlines():
            if not line.strip() or line.startswith(("#","-r ")):
                continue
            package,expected=line.split("==")
            name=package.split("[")[0]
            try:
                actual=metadata.version(name)
            except metadata.PackageNotFoundError:
                raise ValueError(f"Missing dependency {name}") from None
            if actual!=expected:
                raise ValueError(f"Install {name}=={expected} from the pinned requirements")


def private_path(path):
    # Resolve only after rejecting a final symlink, including a dangling one.
    path=Path(path).expanduser().absolute()
    if path.is_symlink() or path.is_junction():
        raise ValueError("Refusing a symbolic link for private state")
    if path.exists():
        info=path.stat()
        if not stat.S_ISREG(info.st_mode):
            raise ValueError("Private state requires a regular file")
        if os.name=="posix" and (info.st_mode & 0o077 or info.st_uid!=os.getuid()):
            raise ValueError("Use an owner-only registry and private keys (mode 0600)")
    parent=path.parent
    if parent.is_symlink() or parent.is_junction():
        raise ValueError("Use a private directory without symbolic links or junctions")
    while not parent.exists() and parent!=parent.parent:
        parent=parent.parent
    if not parent.is_dir() or not os.access(parent,os.W_OK|os.X_OK):
        raise ValueError("Private state directory unavailable")
    if os.name=="posix" and parent.stat().st_mode & 0o022:
        raise ValueError("Use a private directory without group or other write access")
    return path.resolve()


def configuration(env,postgres=False):
    port=env.get("IMMUNEMESH_PORT","8767")
    if not matches(port,r"[0-9]{1,5}") or int(port)>65535:
        raise ValueError("Invalid loopback port")
    token=env.get("IMMUNEMESH_ADMIN_TOKEN")
    if token is not None and not matches(token,r"[!-~]{32,256}"):
        raise ValueError("Invalid administrator token")
    home=Path.home()/".immunemesh"
    key=private_path(env.get("IMMUNEMESH_MFA_KEY_FILE",home/"mfa.key"))
    if key.exists():
        read_key(key)
    if postgres:
        if env.get("IMMUNEMESH_DB") or not env.get("IMMUNEMESH_POSTGRES_DSN"):
            raise ValueError("Choose one backend and configure the local PostgreSQL DSN")
        return None,key
    db=private_path(env.get("IMMUNEMESH_DB") or home/"registry.sqlite3")
    if db==key or (db.exists() and key.exists() and db.samefile(key)):
        raise ValueError("Registry and key must be separate")
    for suffix in ("-wal","-shm","-journal"):
        sidecar=Path(str(db)+suffix)
        if (key==sidecar or sidecar.is_symlink() or sidecar.is_junction()
                or (sidecar.exists() and key.exists() and key.samefile(sidecar))):
            raise ValueError("Unsafe SQLite sidecar path")
        if sidecar.exists():
            private_path(sidecar)
            if sidecar.stat().st_nlink!=1:
                raise ValueError("Refusing linked SQLite sidecar")
    return db,key


def run(env,postgres=False):
    dependencies(postgres)
    db,key=configuration(env,postgres)
    state="new"
    if postgres:
        from .postgres import LOCK_ID, VERSION, connect
        with closing(connect(env["IMMUNEMESH_POSTGRES_DSN"])) as conn:
            if not conn.execute("SELECT pg_try_advisory_lock(?)",(LOCK_ID,)).fetchone()[0]:
                raise StorageUnavailable("Stop the console first")
            if conn.execute("SELECT to_regnamespace('immunemesh') IS NOT NULL").fetchone()[0]:
                versions=conn.execute("SELECT version FROM metadata").fetchall()
                if versions not in ([(1,)],[(2,)],[(VERSION,)]):
                    raise ValueError("Unsupported PostgreSQL schema")
                if versions!=[(1,)]:
                    Vault(conn,True,key)
                state="current" if versions==[(VERSION,)] else "backup required before upgrade"
    elif db.exists():
        with closing(_read(db)) as conn:
            result=inspect(conn)
            if result["schema"]>=4:
                Vault(conn,True,key)
            state="current" if result["schema"]==SCHEMA_VERSION else "backup required before upgrade"
    return dict(backend="postgresql" if postgres else "sqlite",registry=state,host="127.0.0.1",
                permissions="checked" if os.name=="posix" else "verify Windows folder ACLs manually",
                dependencies="direct pins matched")


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--postgres",action="store_true")
    args=parser.parse_args()
    try:
        print(json.dumps(run(os.environ,args.postgres)))
    except (StorageUnavailable,ValueError,OSError,sqlite3.Error) as exc:
        parser.exit(1,f"Preflight failed. {exc}\n")


if __name__=="__main__":
    main()
