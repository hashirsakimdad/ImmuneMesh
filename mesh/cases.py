"""Administrator-only sign-in investigations, separate from browser observations."""
import json
import secrets
from .protocol import check, integer, matches, ProtocolError, unique_json

LIMIT = 64
HISTORY = 16
OUTCOMES = ("expected", "secured", "escalated")
NAME = r"[a-z][a-z0-9._-]{2,31}"


def operator(value):
    return value == "@terminal" or matches(value, NAME)


def valid(case, key):
    if not (type(case) is dict and set(case) == {"id","subject","created","threshold","windowSeconds",
            "count","evidence","revision","history"} and matches(key,r"[0-9a-f]{16}") and key==case["id"]
            and matches(case["subject"],NAME) and integer(case["created"])
            and integer(case["threshold"]) and 2<=case["threshold"]<=10
            and integer(case["windowSeconds"]) and case["windowSeconds"] in (300,900,1800,3600)
            and integer(case["count"]) and case["threshold"]<=case["count"]<=500
            and type(case["evidence"]) is list and len(case["evidence"])==min(10,case["count"])
            and integer(case["revision"]) and case["revision"]>0
            and type(case["history"]) is list and len(case["history"])==min(case["revision"],HISTORY)):
        return False
    for e in case["evidence"]:
        if not (type(e) is dict and set(e)=={"at","event"} and e["event"] in ("denied","mfa_denied")
                and integer(e["at"]) and case["created"]-case["windowSeconds"]<e["at"]<=case["created"]):
            return False
    for i,h in enumerate(case["history"]):
        if not (type(h) is dict and set(h)=={"at","actor","owner","outcome"}
                and integer(h["at"]) and operator(h["actor"]) and operator(h["owner"])
                and (h["outcome"] is None or (i==len(case["history"])-1 and case["revision"]>1
                                               and h["outcome"] in OUTCOMES))):
            return False
    return True


def load(db):
    result=[]
    for key, raw in db.execute("SELECT id,data FROM console_cases LIMIT ?",(LIMIT+1,)):
        if len(result)>=LIMIT or type(raw) is not str or len(raw)>8192:
            raise ValueError("Invalid case storage")
        try:
            item=unique_json(raw.encode())
        except (ProtocolError,UnicodeError):
            raise ValueError("Invalid case encoding") from None
        if not valid(item,key):
            raise ValueError("Invalid investigation")
        result.append(item)
    return sorted(result,key=lambda c:(-c["created"],c["id"]))


def update(access,key,data):
    from .audit import snapshot
    check(type(data) is dict,"invalid_case")
    action=data.get("action")
    fields={"open":{"subject","owner"},"assign":{"id","revision","owner"},
            "resolve":{"id","revision","outcome"}}
    check(isinstance(action,str) and action in fields and set(data)==fields[action]|{"action"},"invalid_case")
    a=access.accounts
    with a.mesh.lock:
        view=snapshot(access,key)
        now=view["asOf"]
        actor=a.sessions[key].name if key in a.sessions else "@terminal"
        existing=view["cases"]
        owner=data.get("owner")
        if action!="resolve":
            check(owner=="@terminal" or any(u["name"]==owner and u["enabled"] and u["role"]=="admin"
                                             for u in view["accounts"]),"invalid_owner")
        remove=None
        if action=="open":
            name=data["subject"]
            check(matches(name,NAME),"invalid_subject")
            check(any(x["subject"]==name for x in view["alerts"]),"alert_expired",409)
            check(not any(c["subject"]==name and not c["history"][-1]["outcome"] for c in existing),
                  "already_open",409)
            if len(existing)>=LIMIT:
                remove=next((c["id"] for c in reversed(existing) if c["history"][-1]["outcome"]),None)
                check(remove,"case_capacity",409)
            events=[dict(at=e["at"],event=e["event"]) for e in view["events"]
                    if e["subject"]==name and e["kind"]=="rejected" and now-view["windowSeconds"]<e["at"]<=now]
            item=dict(id=secrets.token_hex(8),subject=name,created=now,threshold=view["threshold"],
                      windowSeconds=view["windowSeconds"],count=len(events),evidence=events[:10],
                      revision=0,history=[])
            event="case_opened"
        else:
            check(integer(data["revision"]) and matches(data["id"],r"[0-9a-f]{16}"),"invalid_case")
            item=next((c for c in existing if c["id"]==data["id"]),None)
            check(item and item["revision"]==data["revision"] and not item["history"][-1]["outcome"],
                  "case_changed",409)
            previous=item["history"][-1]["owner"]
            if action=="resolve":
                check(data["outcome"] in OUTCOMES,"invalid_resolution")
                owner=previous
                event="case_resolved"
            else:
                check(owner!=previous,"owner_unchanged")
                event="case_assigned"
        step=dict(at=now,actor=actor,owner=owner,outcome=data.get("outcome"))
        item["history"]=(item["history"]+[step])[-HISTORY:]
        item["revision"]+=1
        check(valid(item,item["id"]),"invalid_case")
        a.db.execute("BEGIN IMMEDIATE")
        try:
            if remove:
                a.db.execute("DELETE FROM console_cases WHERE id=?",(remove,))
            if action=="open":
                a.db.execute("INSERT INTO console_cases(id,data) VALUES(?,?)",(item["id"],json.dumps(item)))
            else:
                a.db.execute("UPDATE console_cases SET data=? WHERE id=?",(json.dumps(item),item["id"]))
            a.record(actor,event,item["subject"])
            a.db.commit()
        except BaseException:
            a.db.rollback()
            raise
        return item
