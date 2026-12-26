"""Bounded operator security monitoring. No secrets or session handles."""
from collections import Counter
from .protocol import check, integer
from . import cases

WINDOW = 300
THRESHOLD = 3
HISTORY_LIMIT = 200
POLICY_TABLES = {
    "console_policy": """CREATE TABLE console_policy (
        id INTEGER PRIMARY KEY CHECK(id=1), threshold INTEGER NOT NULL, seconds INTEGER NOT NULL,
        retention INTEGER NOT NULL, announce INTEGER NOT NULL, revision INTEGER NOT NULL)""",
    "console_cases": "CREATE TABLE console_cases (id TEXT PRIMARY KEY, data TEXT NOT NULL)"
}
DEFAULT = dict(threshold=THRESHOLD, windowSeconds=WINDOW, historyLimit=HISTORY_LIMIT,
               announce=True, revision=0)


def valid_policy(value):
    return (type(value) is dict and set(value) == set(DEFAULT)
            and integer(value["threshold"]) and 2 <= value["threshold"] <= 10
            and integer(value["windowSeconds"]) and value["windowSeconds"] in (300,900,1800,3600)
            and integer(value["historyLimit"]) and value["historyLimit"] in (100,200,500)
            and type(value["announce"]) is bool and integer(value["revision"]))


def policy(db):
    rows = db.execute("SELECT id,threshold,seconds,retention,announce,revision FROM console_policy LIMIT 2").fetchall()
    if not rows:
        return DEFAULT.copy()
    key, threshold, seconds, retention, announce, revision = rows[0]
    value = dict(threshold=threshold, windowSeconds=seconds, historyLimit=retention,
                 announce=bool(announce), revision=revision)
    if (len(rows) != 1 or key != 1 or announce not in (0,1) or not valid_policy(value)
            or not 1 <= revision <= 2147483647):
        raise ValueError("Invalid alert policy")
    return value


def configure(access, key, data):
    check(type(data) is dict and set(data) == {"policy","confirmTrim"} and valid_policy(data["policy"])
          and type(data["confirmTrim"]) is bool, "invalid_policy")
    value = data["policy"]
    a = access.accounts
    with a.mesh.lock:
        access.authorize(key)
        current = policy(a.db)
        check(value["revision"] == current["revision"] < 2147483647, "policy_changed", 409)
        check(value["historyLimit"] >= current["historyLimit"] or data["confirmTrim"], "trim_confirmation")
        if current == value:
            return current
        actor = a.sessions[key].name if key in a.sessions else "@terminal"
        a.db.execute("BEGIN IMMEDIATE")
        try:
            a.db.execute("""INSERT INTO console_policy VALUES(1,?,?,?,?,?)
                ON CONFLICT(id) DO UPDATE SET threshold=excluded.threshold, seconds=excluded.seconds,
                retention=excluded.retention, announce=excluded.announce, revision=excluded.revision""",
                (value["threshold"],value["windowSeconds"],value["historyLimit"],
                 int(value["announce"]),current["revision"]+1))
            a.record(actor, "alert_settings", "security.policy")
            a.db.commit()
        except BaseException:
            a.db.rollback()
            raise
        return policy(a.db)



def classify(actor, event):
    if event == "login":
        return "accepted"
    # Only unauthenticated MFA failures are sign-in attempts. Older records
    # cannot distinguish enrollment errors from authentication failures.
    if event == "denied" or (event == "mfa_denied" and actor == "@unknown"):
        return "rejected"
    return "other"


def report(now, accounts, sessions, history, settings=None):
    settings = settings or DEFAULT.copy()
    events = []
    recent = Counter()
    hourly = Counter()
    for at, actor, event, subject in history:
        kind = classify(actor, event)
        events.append(dict(at=at, actor=actor, event=event, subject=subject, kind=kind))
        if now - 3600 < at <= now:
            hourly[kind] += 1
            if kind == "rejected" and at > now - settings["windowSeconds"]:
                recent[subject] += 1
    enabled = [a for a in accounts if a["enabled"]]
    return dict(asOf=now, historyLimit=settings["historyLimit"], atCapacity=len(events) >= settings["historyLimit"],
                windowSeconds=settings["windowSeconds"], threshold=settings["threshold"], policy=settings,
                alerts=[dict(subject=name, count=count) for name, count in recent.most_common()
                        if count >= settings["threshold"]],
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
        investigations = cases.load(accounts.db)
        settings = policy(accounts.db)
        rows = accounts.db.execute("""SELECT at,actor,event,subject FROM console_audit
                                      ORDER BY serial DESC LIMIT ?""", (settings["historyLimit"],)).fetchall()
    return report(now, users, active, rows, settings) | {"cases":investigations}
