"""Offline backup, migration, integrity checks and recovery for trusted registries."""
import argparse
from contextlib import closing
import json
import os
from pathlib import Path
import sqlite3
import tempfile

from .registry import Registry, load_registry, schema_version
from .server import MAX_AGENTS


def inspect(db):
    db.execute("PRAGMA trusted_schema=OFF")
    if db.execute("PRAGMA integrity_check(1)").fetchone() != ("ok",):
        raise ValueError("Database integrity check failed")
    agents, incidents = load_registry(db, MAX_AGENTS)
    return {"schema":schema_version(db),"agents":len(agents),"incidents":len(incidents)}


def _read(path):
    source=Path(path).expanduser().resolve(strict=True)
    if not source.is_file():
        raise ValueError("Registry must be a regular file")
    db=sqlite3.connect(source.as_uri()+"?mode=ro",uri=True,timeout=1)
    db.execute("PRAGMA query_only=ON")
    db.execute("BEGIN")
    return db


def verify(source):
    with closing(_read(source)) as db:
        return inspect(db)


def _progress(status, remaining, total):
    if status in (sqlite3.SQLITE_BUSY,sqlite3.SQLITE_LOCKED):
        raise sqlite3.OperationalError("Stop the local console before copying the registry")


def copy_registry(source, destination, *, upgrade=False):
    """Publish a complete validated new file or nothing. Never replace an existing file."""
    target=Path(destination).expanduser().absolute()
    if os.path.lexists(target):
        raise FileExistsError("Destination already exists")
    if any(os.path.lexists(str(target)+suffix) for suffix in ("-wal","-shm","-journal")):
        raise FileExistsError("Destination has existing SQLite sidecar files")
    with closing(_read(source)) as db:
        summary=inspect(db)
        target.parent.mkdir(parents=True,exist_ok=True,mode=0o700)
        with tempfile.TemporaryDirectory(dir=target.parent,prefix=".immunemesh-") as work:
            tmp=Path(work)/"registry.sqlite3"
            tmp.touch(mode=0o600,exist_ok=False)
            with closing(sqlite3.connect(tmp)) as dest:
                db.backup(dest,pages=128,progress=_progress)
            if upgrade:
                Registry(tmp, MAX_AGENTS).close()
            result=verify(tmp)
            if any(summary[k]!=result[k] for k in ("agents","incidents")):
                raise ValueError("Registry counts changed during recovery")
            # Same filesystem, exclusive create. A competing writer cannot be overwritten.
            os.link(tmp,target)
            return result


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    commands=parser.add_subparsers(dest="action",required=True)
    for action in ("verify","backup","restore","migrate"):
        command=commands.add_parser(action)
        command.add_argument("source",type=Path)
        if action!="verify":
            command.add_argument("destination",type=Path,help="New local SQLite file")
    args=parser.parse_args()
    try:
        if args.action=="verify":
            summary=verify(args.source)
        else:
            summary=copy_registry(args.source,args.destination,upgrade=args.action!="backup")
    except (ValueError,OSError,sqlite3.Error) as exc:
        parser.exit(1,f"Registry operation failed. {exc}\n")
    print(json.dumps({"operation":args.action,**summary}))


if __name__ == "__main__":
    main()
