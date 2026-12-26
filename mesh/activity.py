"""Bounded operator metadata for one mesh process. Call under the mesh lock."""
from collections import Counter, deque


class Activity:
    LIMIT = 128

    def __init__(self, agents, now):
        self.events = deque(maxlen=self.LIMIT)
        self.serial = 0
        self.evidence = {}
        self.reviews = {}
        self.connections = Counter()
        self.disconnected = set()
        self.deadlines = {}
        for name, agent in agents.items():
            if not agent.revoked and agent.until > now and (agent.publish or agent.read):
                self.deadlines[name, "consent-expired"] = agent.until

    def _append(self, name, kind, at, evidence=None):
        if len(self.events) == self.LIMIT:
            old = self.events[0]["id"]
            self.evidence.pop(str(old), None)
            self.reviews.pop(f"event:{old}", None)
        self.serial += 1
        self.events.append(dict(id=self.serial, agentId=name, kind=kind, at=at))
        if evidence is not None:
            self.evidence[str(self.serial)] = dict(evidence)

    def expire(self, now):
        due = sorted((at, name, kind) for (name, kind), at in self.deadlines.items() if at <= now)
        for at, name, kind in due:
            del self.deadlines[name, kind]
            self._append(name, kind, at)

    @staticmethod
    def decision(kind, agent):
        """Capture only the checks relevant to this committed operation."""
        if kind == "revoke":
            return {"authority": "operator"}
        record = {"authority": "signed", "sequence": agent.seq}
        if kind == "consent":
            record.update(publish=agent.publish, read=agent.read, until=agent.until)
        elif kind in ("publish", "read", "subscribe"):
            record.update(grant=agent.consent_seq, until=agent.until)
            if kind == "publish":
                record["expires"] = agent.publication_until
        return record

    def committed(self, name, kind, at, agent, *, captured=None):
        """Only called after a successful write, including the full demo batch."""
        self.expire(at)
        self.disconnected.discard(name)
        if kind in ("consent", "revoke"):
            self.deadlines.pop((name, "publication-expired"), None)
            self.deadlines.pop((name, "consent-expired"), None)
            if kind == "consent" and (agent.publish or agent.read):
                self.deadlines[name, "consent-expired"] = agent.until
        elif kind == "publish":
            self.deadlines[name, "publication-expired"] = agent.publication_until
        elif kind == "subscribe":
            self.connections[name] += 1
        # Staged demo commands must retain their own sequence, not the last
        # sequence of the synthetic identity at the time the batch commits.
        evidence = self.decision(kind, agent) if captured is None else captured
        self._append(name, kind, at, evidence)

    def disconnect(self, name, at):
        if self.connections[name] <= 0:
            return
        self.connections[name] -= 1
        if not self.connections[name]:
            self.expire(at)
            self.disconnected.add(name)
            self._append(name, "disconnect", at)

    def status(self, row):
        name = row["agentId"]
        if row["revoked"]:
            return "revoked"
        if name in self.disconnected:
            return "disconnected"
        if row["publishing"] or (row["readConsent"] and self.connections[name]):
            return "active"
        return "idle"
