"""Exercise login and recovery end to end using only disposable local data."""
from pathlib import Path
import secrets
import tempfile

from fastapi.testclient import TestClient
import pyotp

from .maintenance import verify
from .preflight import dependencies
from .recovery import publish, restore, seal
from .server import make_app


def run():
    dependencies(False)
    now = 1800000000
    token = secrets.token_hex(32)
    user = dict(name="drill.admin", password=secrets.token_hex(20))

    def console(path):
        app = make_app(token, lambda: now, database=path, mfa_key_file=factor)
        return TestClient(app, base_url="http://127.0.0.1")

    def post(client, route, data, auth=token, expected=200):
        response = client.post("/console/api/" + route, json=data, headers={"X-Admin-Token":auth})
        if response.status_code != expected:
            raise RuntimeError(f"Unexpected {route} result ({response.status_code})")
        return response.json()

    with tempfile.TemporaryDirectory(prefix="immunemesh-drill-") as folder:
        root = Path(folder)
        original, recovered = root/"original.sqlite3", root/"recovered.sqlite3"
        archive, key, factor = root/"snapshot.imbackup", root/"archive.key", root/"factor.key"
        with console(original) as client:
            post(client, "operators", user | dict(role="admin", action="create"))
            session = post(client, "login", user)["token"]
            setup = post(client, "mfa", dict(action="begin", password=user["password"]), session)
            otp = pyotp.TOTP(setup["secret"])
            result = post(client, "mfa", dict(action="confirm", code=otp.at(now)), session)
            backup = result["codes"][0]
            post(client, "login", user | dict(code=backup))
        before = original.read_bytes()
        publish(key, secrets.token_bytes(32))
        seal(archive, key, source=original, mfa_file=factor)
        restore(archive, key, target=recovered, mfa_file=factor)
        if verify(original) != verify(recovered):
            raise RuntimeError("Restored registry counts differ")
        now += 30
        with console(recovered) as client:
            post(client, "login", user, expected=401)
            post(client, "login", user | dict(code=backup), expected=403)
            post(client, "login", user | dict(code=otp.at(now)))
        with console(recovered) as client:
            post(client, "login", user | dict(code=otp.at(now)), expected=403)
            now += 30
            post(client, "login", user | dict(code=otp.at(now)))
        if before != original.read_bytes():
            raise RuntimeError("Original registry changed during recovery")


if __name__ == "__main__":
    run()
    print("PASS  Disposable recovery, software authenticator, spent backup code and restart.")
    print("The desktop toolbar and physical authenticator still require manual checks.")
