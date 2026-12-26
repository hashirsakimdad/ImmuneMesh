"""Explicit, one-shot local admin notifications. No background delivery or retries."""
from email.message import EmailMessage
import os
import secrets
import smtplib
import ssl

import httpx
from .protocol import check, matches, integer, ProtocolError


def summary(row):
    priority = row.get("priority", {}).get("label", "clear")
    return ("ImmuneMesh case #" + row["id"][-6:] + " · " + row["status"]
            + " · " + ("unassigned" if priority == "clear" else priority)
            + " · " + str(len(row["codes"])) + " indicator(s)")


class Delivery:
    def __init__(self, env):
        self.webhook = env.get("IMMUNEMESH_SLACK_WEBHOOK", "")
        self.host = env.get("IMMUNEMESH_SMTP_HOST", "")
        self.sender = env.get("IMMUNEMESH_SMTP_FROM", "")
        self.recipient = env.get("IMMUNEMESH_SMTP_TO", "")
        self.user = env.get("IMMUNEMESH_SMTP_USER", "")
        self.password = env.get("IMMUNEMESH_SMTP_PASSWORD", "")
        self.enabled = env.get("IMMUNEMESH_NOTIFICATIONS") == "on"

    def configured(self, channel):
        if not self.enabled:
            return False
        if channel == "slack":
            return matches(self.webhook, r"https://hooks\.slack\.com/services/[A-Za-z0-9_-]+/[A-Za-z0-9_-]+/[A-Za-z0-9_-]+")
        address = r"[a-zA-Z0-9._+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}"
        return bool(channel == "email" and matches(self.host, r"[a-zA-Z0-9.-]{1,253}")
                    and matches(self.sender, address) and matches(self.recipient, address)
                    and self.user and self.password)

    def deliver(self, channel, text):
        if not self.configured(channel):
            raise ValueError("Channel disabled")
        if channel == "slack":
            with httpx.Client(timeout=5, trust_env=False, follow_redirects=False) as client:
                with client.stream("POST", self.webhook, json={"text":text}) as response:
                    if response.status_code != 200:
                        raise ValueError("Delivery not acknowledged")
            return
        message = EmailMessage()
        message["From"], message["To"] = self.sender, self.recipient
        message["Subject"] = "ImmuneMesh case review"
        message.set_content(text)
        with smtplib.SMTP_SSL(self.host, 465, timeout=5, context=ssl.create_default_context()) as smtp:
            smtp.login(self.user, self.password)
            smtp.send_message(message)


class Notifications:
    def __init__(self, mesh, access):
        self.mesh = mesh
        self.access = access
        self.delivery = Delivery(os.environ)
        self.pending = {}
        self.last = {}

    def handle(self, data, token):
        with self.mesh.lock:
            self.access.authorize(token)
            now = self.mesh.clock()
            self.pending = {k:v for k,v in self.pending.items() if v[-1] > now}
            check(type(data) is dict and data.get("channel") in ("slack","email")
                  and matches(data.get("id"),r"[a-f0-9]{16}") and integer(data.get("revision"))
                  and integer(data.get("version")), "invalid_notification")
            fields = {"channel","id","version","revision"}
            row = self.mesh.incidents.rows.get(data["id"])
            check(row and row["revision"] == data["revision"]
                  and row.get("priority",{}).get("version",0) == data["version"],
                  "incident_changed",409)
            channel = data["channel"]
            text = summary(row)
            configured = self.delivery.configured(channel)
            if set(data) == fields:
                code = secrets.token_hex(16) if configured else None
                if code:
                    if len(self.pending) >= 64:
                        self.pending.pop(next(iter(self.pending)))
                    self.pending[token] = (code, data.copy(), now+60)
                return {"message":text,"confirmation":code}
            check(set(data) == fields | {"confirmation"} and configured
                  and matches(data["confirmation"],r"[a-f0-9]{32}"),"channel_disabled",409)
            pending = self.pending.pop(token, None)
            check(pending and secrets.compare_digest(pending[0],data["confirmation"])
                  and pending[1] == {k:data[k] for k in fields}, "preview_required",409)
            check(now >= self.last.get(channel, -60)+60, "rate_limited",429)
            self.last[channel] = now
        try:
            self.delivery.deliver(channel, text)
        except Exception:
            # Never expose webhook paths, SMTP credentials or remote diagnostics.
            raise ProtocolError("delivery_unconfirmed",502) from None
        return {"accepted":True}
