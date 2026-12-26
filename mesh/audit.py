"""Read-only, bounded operator security monitoring. No secrets or session handles."""
from collections import Counter

WINDOW = 300
THRESHOLD = 3
HISTORY_LIMIT = 200


def classify(actor, event):
    if event == "login":
        return "accepted"
    # Only unauthenticated MFA failures are sign-in attempts. Older records
    # cannot distinguish enrollment errors from authentication failures.
    if event == "denied" or (event == "mfa_denied" and actor == "@unknown"):
        return "rejected"
    return "other"


def report(now, accounts, sessions, history):
    events = []
    recent = Counter()
    hourly = Counter()
    for at, actor, event, subject in history:
        kind = classify(actor, event)
        events.append(dict(at=at, actor=actor, event=event, subject=subject, kind=kind))
        if now - 3600 < at <= now:
            hourly[kind] += 1
            if kind == "rejected" and at > now - WINDOW:
                recent[subject] += 1
    enabled = [a for a in accounts if a["enabled"]]
    return dict(asOf=now, historyLimit=HISTORY_LIMIT, atCapacity=len(events) >= HISTORY_LIMIT,
                windowSeconds=WINDOW, threshold=THRESHOLD,
                alerts=[dict(subject=name, count=count) for name, count in recent.most_common()
                        if count >= THRESHOLD],
                summary=dict(enabled=len(enabled), protected=sum(a["mfa"] for a in enabled),
                             accepted=hourly["accepted"], rejected=hourly["rejected"]),
                accounts=accounts, sessions=sessions, events=events)


def snapshot(access, key):
    accounts = access.accounts
    with accounts.mesh.lock:
        access.authorize(key)
        accounts.expire()
        now = int(accounts.mesh.clock())
        users = [dict(name=name, role=role, enabled=bool(enabled), mfa=bool(enrolled))
                 for name, role, enabled, enrolled in accounts.db.execute("""
                     SELECT u.name,u.role,u.enabled,f.name IS NOT NULL
                     FROM console_users u LEFT JOIN console_factors f ON f.name=u.name
                     ORDER BY u.name""")]
        active = [dict(name=s.name, role=s.role, started=int(s.started), lastActive=int(s.active),
                       expires=int(s.expires), current=k == key)
                  for k, s in sorted(accounts.sessions.items(), key=lambda pair: -pair[1].active)]
        rows = accounts.db.execute("""SELECT at,actor,event,subject FROM console_audit
                                      ORDER BY serial DESC LIMIT ?""", (HISTORY_LIMIT,)).fetchall()
    return report(now, users, active, rows)
