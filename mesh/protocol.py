"""Strict, versioned, signed command protocol for the local mesh lab."""
import base64
import hashlib
import json
import re

from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PublicKey

INDICATORS = frozenset(
    [f"IM-{i:03}" for i in range(1, 11)]
    + [f"IM-H{i:03}" for i in range(1, 11)]
    + [f"IM-C{i:03}" for i in range(1, 5)]
    + [f"IM-T{i:03}" for i in range(1, 4)]
)
MAX_INT = 2**53 - 1
FIELDS = {"version", "meshId", "type", "agentId", "seq", "issuedAt", "expiresAt", "payload", "signature"}
PAYLOAD = {
    "register": ("publicKey",),
    "consent": ("publish", "read", "until"),
    "publish": ("consentSeq", "basis", "indicatorIds"),
    "read": ("consentSeq",),
    "subscribe": ("consentSeq",),
}


class StorageUnavailable(RuntimeError):
    """Safe storage error without connection details or query parameters."""


class ProtocolError(Exception):
    def __init__(self, code, status=400):
        self.code, self.status = code, status


def check(condition, code="invalid_command", status=400):
    if not condition:
        raise ProtocolError(code, status)


def integer(value):
    return type(value) is int and 0 <= value <= MAX_INT


def matches(value, pattern):
    return isinstance(value, str) and re.fullmatch(pattern, value) is not None


def decode(value, length):
    check(matches(value, r"[A-Za-z0-9_-]{" + str((length * 8 + 5) // 6) + "}"))
    raw = base64.urlsafe_b64decode(value + "=" * (-len(value) % 4))
    check(len(raw) == length and base64.urlsafe_b64encode(raw).decode().rstrip("=") == value)
    return raw


def agent_id(public_key):
    return "a-" + hashlib.sha256(public_key).hexdigest()


def unique_json(raw):
    def pairs(items):
        result = {}
        for key, value in items:
            check(key not in result, "duplicate_json_key")
            result[key] = value
        return result

    def constant(_):
        raise ValueError("unsupported JSON constant")

    try:
        return json.loads(raw.decode("utf-8"), object_pairs_hook=pairs, parse_constant=constant)
    except (UnicodeError, ValueError, RecursionError):
        raise ProtocolError("invalid_json") from None


def validate(command, kind, mesh_id, now):
    check(type(command) is dict and set(command) == FIELDS)
    c = command
    check(type(c["version"]) is int and c["version"] == 1 and c["type"] == kind)
    check(c["meshId"] == mesh_id, "wrong_mesh", 403)
    check(matches(c["agentId"], r"a-[a-f0-9]{64}"))
    check(all(integer(c[k]) for k in ("seq", "issuedAt", "expiresAt")) and c["seq"] > 0)
    check(c["issuedAt"] <= now + 5 and now < c["expiresAt"] <= c["issuedAt"] + 60
          and c["issuedAt"] < c["expiresAt"], "expired_or_invalid_time", 403)
    decode(c["signature"], 64)
    p = c["payload"]
    check(type(p) is dict and set(p) == set(PAYLOAD[kind]))
    if kind == "register":
        check(agent_id(decode(p["publicKey"], 32)) == c["agentId"], "identity_mismatch", 403)
    elif kind == "consent":
        check(type(p["publish"]) is bool and type(p["read"]) is bool and integer(p["until"]))
        check((now < p["until"] <= now + 600) if (p["publish"] or p["read"])
              else p["until"] == c["issuedAt"], "invalid_consent_time")
    else:
        check(integer(p["consentSeq"]) and p["consentSeq"] > 0)
        if kind == "publish":
            ids = p["indicatorIds"]
            check(p["basis"] == "synthetic-lab")
            check(type(ids) is list and 1 <= len(ids) <= 27)
            check(all(type(i) is str and i in INDICATORS for i in ids))
            check(ids == sorted(set(ids)), "noncanonical_indicators")
    return c


def signed_bytes(c):
    values = [c[k] for k in ("version", "meshId", "type", "agentId", "seq", "issuedAt", "expiresAt")]
    values.append([c["payload"][k] for k in PAYLOAD[c["type"]]])
    return json.dumps(values, separators=(",", ":"), ensure_ascii=True).encode("ascii")


def verify(c, key):
    try:
        Ed25519PublicKey.from_public_bytes(key).verify(decode(c["signature"], 64), signed_bytes(c))
    except (InvalidSignature, ValueError):
        raise ProtocolError("invalid_signature", 403) from None
