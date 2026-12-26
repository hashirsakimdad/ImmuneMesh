"""Named-account TOTP. No third-party QR service or plaintext seed in the registry."""
import hashlib
import hmac
import os
from pathlib import Path
import secrets
import stat

from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
import pyotp
import qrcode

from .protocol import matches


def enrollment(name, secret):
    uri = pyotp.TOTP(secret).provisioning_uri(name=name, issuer_name="ImmuneMesh")
    qr = qrcode.QRCode(border=4)
    qr.add_data(uri)
    qr.make(fit=True)
    return {"secret": secret, "matrix": ["".join("1" if b else "0" for b in row)
                                         for row in qr.get_matrix()]}


def verify_step(secret, code, now, last):
    if matches(code, r"[0-9]{6}"):
        # Use integer counters to avoid local timezone and DST conversions.
        current = int(now) // 30
        otp = pyotp.TOTP(secret)
        for step in (current + 1, current, current - 1):
            if step > last and hmac.compare_digest(otp.generate_otp(step), code):
                return step
    return None


def new_backups():
    codes = [secrets.token_hex(16) for _ in range(10)]
    return codes, b"".join(hashlib.sha256(c.encode()).digest() for c in codes)


def consume_backup(backups, code):
    if matches(code, r"[0-9a-f]{32}"):
        digest = hashlib.sha256(code.encode()).digest()
        for i in range(0, len(backups), 32):
            if hmac.compare_digest(backups[i:i+32], digest):
                return backups[:i] + backups[i+32:]
    return None


def read_key(path):
    """Load a private binary key, rejecting symlinks and unsafe POSIX access."""
    path = Path(path).expanduser()
    info = path.lstat()
    if not stat.S_ISREG(info.st_mode):
        raise ValueError("Expected a regular private key file")
    flags = os.O_RDONLY | getattr(os, "O_BINARY", 0) | getattr(os, "O_NOFOLLOW", 0)
    with os.fdopen(os.open(path,flags),"rb") as stream:
        meta = os.fstat(stream.fileno())
        if (not os.path.samestat(info, meta) or meta.st_size != 32
                or (os.name == "posix" and (meta.st_mode & 0o077 or meta.st_uid != os.getuid()))):
            raise ValueError("Invalid or insecure key file")
        key = stream.read(33)
    if len(key) != 32:
        raise ValueError("Invalid key file")
    return key


class Vault:
    def __init__(self, db, persistent, path):
        self.path = Path(path).expanduser() if persistent and path else None
        self.key_digest = None
        self.cipher = None if persistent else AESGCM(secrets.token_bytes(32))
        # Never create a replacement key when there is already encrypted data.
        for name, sealed in db.execute("SELECT name,sealed FROM console_factors"):
            self.prepare(create=False)
            self.open(name, sealed)

    @property
    def available(self):
        return self.cipher is not None or self.path is not None

    def prepare(self, *, create):
        if self.cipher is not None and (not self.path or not create):
            return
        if self.path is None:
            raise ValueError("Configure IMMUNEMESH_MFA_KEY_FILE for this registry")
        try:
            if create and self.cipher is None:
                self.path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
                try:
                    fd = os.open(self.path, os.O_WRONLY | os.O_CREAT | os.O_EXCL |
                                 getattr(os, "O_BINARY", 0), 0o600)
                except FileExistsError:
                    pass
                else:
                    with os.fdopen(fd, "wb") as stream:
                        stream.write(secrets.token_bytes(32))
                        stream.flush()
                        os.fsync(stream.fileno())
            key = read_key(self.path)
            digest = hashlib.sha256(key).digest()
            if self.key_digest is not None and not hmac.compare_digest(digest, self.key_digest):
                raise ValueError("MFA key file changed during enrollment")
            self.key_digest = digest
            self.cipher = AESGCM(key)
        except OSError:
            raise ValueError("MFA key file unavailable") from None

    def seal(self, name, secret):
        nonce = secrets.token_bytes(12)
        return nonce + self.cipher.encrypt(nonce, secret.encode(), name.encode())

    def open(self, name, sealed):
        try:
            return self.cipher.decrypt(sealed[:12], sealed[12:], name.encode()).decode("ascii")
        except (InvalidTag, UnicodeError):
            raise ValueError("Cannot authenticate MFA data with this key file") from None
