"""Process-local capabilities. One active delegation per non-admin role."""
import hmac
import secrets
from .accounts import Accounts
from .protocol import check, matches


class Access:
    TTL = 3600

    def __init__(self, token, mesh, mfa_key_file=None):
        if not matches(token, r"[!-~]{32,256}"):
            raise ValueError("A random visible ASCII admin token (32–256 characters) is required")
        self.admin = token
        self.mesh = mesh
        self.delegated = {}
        self.accounts = Accounts(mesh, mfa_key_file)

    def authorize(self, token, roles=("admin",)):
        check(matches(token, r"[!-~]{32,256}"), "access_denied", 403)
        with self.mesh.lock:
            role = "admin" if hmac.compare_digest(token, self.admin) else None
            for candidate, (value, expiry) in self.delegated.items():
                if hmac.compare_digest(token, value) and self.mesh.clock() < expiry:
                    role = candidate
            role = role or self.accounts.role(token)
            check(role in roles, "access_denied", 403)
            return role

    def manage(self, data):
        check(type(data) is dict and set(data) == {"role","action"}
              and data["role"] in ("viewer","analyst") and data["action"] in ("issue","revoke"),
              "invalid_delegation")
        role = data["role"]
        with self.mesh.lock:
            if data["action"] == "revoke":
                self.delegated.pop(role, None)
                return {"role":role,"token":None,"expires":None}
            value, expires = secrets.token_hex(32), int(self.mesh.clock()) + self.TTL
            self.delegated[role] = (value,expires)
            return {"role":role,"token":value,"expires":expires}
