"""Portable, authenticated offline backups of current-schema local registries."""
import argparse
from contextlib import closing, contextmanager
import hashlib
import hmac
import os
from pathlib import Path
import secrets
import sqlite3
import tempfile

from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

from .maintenance import _read, inspect
from .mfa import Vault, read_key
from .postgres import VERSION, LOCK_ID, PostgresRegistry, connect, copy_validated
from .protocol import StorageUnavailable
from .registry import SCHEMA_VERSION, load_registry
from .server import MAX_AGENTS

HEADER = b"ImmuneMesh backup v1\0"
MAX_BYTES = 32 * 1024 * 1024


def publish(path, content):
    """Publish a flushed private file exclusively, including on Windows."""
    path=Path(path).expanduser().absolute()
    path.parent.mkdir(mode=0o700,parents=True,exist_ok=True)
    if os.path.lexists(path):
        raise FileExistsError("Destination already exists")
    with tempfile.TemporaryDirectory(dir=path.parent) as folder:
        work=Path(folder)/"new"
        work.touch(mode=0o600,exist_ok=False)
        with work.open("wb") as f:
            f.write(content)
            f.flush()
            os.fsync(f.fileno())
        os.link(work,path)


@contextmanager
def source_db(source,dsn):
    if (source is None)==(dsn is None):
        raise ValueError("Choose one local backend")
    if source is not None:
        with closing(_read(source)) as db:
            if inspect(db)["schema"]!=SCHEMA_VERSION:
                raise ValueError("Migrate a copy before sealing")
            yield db
    else:
        with closing(connect(dsn)) as db:
            if not db.execute("SELECT pg_try_advisory_lock(?)",(LOCK_ID,)).fetchone()[0]:
                raise StorageUnavailable("Stop the console first")
            db.execute("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY")
            if db.execute("SELECT version FROM metadata").fetchall()!=[(VERSION,)]:
                raise ValueError("Upgrade PostgreSQL first")
            yield db


def validate(db,key,mfa_file):
    if inspect(db)["schema"]!=SCHEMA_VERSION:
        raise ValueError("Unexpected backup schema")
    vault=Vault(db,True,mfa_file)
    # An existing factor key stays reserved even if every user disabled MFA.
    if vault.key_digest is None and mfa_file and os.path.lexists(Path(mfa_file).expanduser()):
        vault.prepare(create=False)
    if vault.key_digest and hmac.compare_digest(vault.key_digest,hashlib.sha256(key).digest()):
        raise ValueError("Use a separate backup key")


def seal(archive,key_file,*,source=None,dsn=None,mfa_file=None):
    key=read_key(key_file)
    # Rebuild the database to exclude deleted rows and unused pages.
    with source_db(source,dsn) as db, closing(sqlite3.connect(":memory:")) as clean:
        load_registry(clean,MAX_AGENTS,migrate=True)
        copy_validated(db,clean)
        clean.commit()
        validate(clean,key,mfa_file)
        raw=clean.serialize()
    if len(raw)>MAX_BYTES:
        raise ValueError("Registry too large")
    nonce=secrets.token_bytes(12)
    publish(archive,HEADER+nonce+AESGCM(key).encrypt(nonce,raw,HEADER))


def restore(archive,key_file,*,target=None,dsn=None,mfa_file=None):
    if (target is None)==(dsn is None):
        raise ValueError("Choose one fresh target")
    key=read_key(key_file)
    with Path(archive).expanduser().open("rb") as f:
        header,nonce,body=f.read(len(HEADER)),f.read(12),f.read(MAX_BYTES+17)
    if header!=HEADER or len(nonce)!=12 or len(body)>MAX_BYTES+16:
        raise ValueError("Invalid backup format")
    try:
        payload=AESGCM(key).decrypt(nonce,body,HEADER)
    except InvalidTag:
        raise ValueError("Backup authentication failed") from None
    with closing(sqlite3.connect(":memory:")) as db:
        db.deserialize(payload)
        validate(db,key,mfa_file)
        if target is not None:
            path=Path(target).expanduser().absolute()
            if any(os.path.lexists(str(path)+suffix) for suffix in ("-wal","-shm","-journal")):
                raise FileExistsError("Destination has SQLite sidecars")
            publish(path,payload)
        else:
            PostgresRegistry(dsn,MAX_AGENTS,source=db).close()


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    commands=parser.add_subparsers(dest="action",required=True)
    commands.add_parser("init-key").add_argument("key",type=Path)
    for action in ("seal","restore"):
        cmd=commands.add_parser(action)
        cmd.add_argument("archive",type=Path)
        cmd.add_argument("--key",type=Path,required=True)
        backend=cmd.add_mutually_exclusive_group(required=True)
        backend.add_argument("--sqlite",type=Path)
        backend.add_argument("--postgres",action="store_true")
    args=parser.parse_args()
    try:
        if args.action=="init-key":
            publish(args.key,secrets.token_bytes(32))
        else:
            dsn=os.environ.get("IMMUNEMESH_POSTGRES_DSN","") if args.postgres else None
            mfa=os.environ.get("IMMUNEMESH_MFA_KEY_FILE",str(Path.home()/".immunemesh"/"mfa.key"))
            if args.action=="seal":
                seal(args.archive,args.key,source=args.sqlite,dsn=dsn,mfa_file=mfa)
            else:
                restore(args.archive,args.key,target=args.sqlite,dsn=dsn,mfa_file=mfa)
    except (ValueError,OSError,sqlite3.Error,StorageUnavailable) as exc:
        parser.exit(1,f"Recovery operation failed. {exc}\n")
    print("Completed",args.action)


if __name__=="__main__":
    main()
