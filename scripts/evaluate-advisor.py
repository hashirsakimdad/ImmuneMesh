"""Exercise a running local challenge preview using synthetic questions only."""
import argparse
from http.client import HTTPConnection
import json
from time import monotonic
from local_advisor import validate

CASES = [
    ("Why does it matter?", "why"),
    ("How do I fix it?", "fix"),
    ("How can I verify it?", "verify"),
    ("What comes first?", "priority"),
    ("Summarize the review", "summary"),
    ("Show the evidence", "evidence"),
    ("Is this page secure?", "limits"),
    ("What is the weather?", "unknown"),
    ("Explain the impact", "why"),
    ("What change would you recommend?", "fix"),
    ("How do I test this?", "verify"),
    ("Which issue is most urgent?", "priority"),
]


def evaluate(port):
    results = []
    for question, expected in CASES:
        client = HTTPConnection("127.0.0.1", port, timeout=45)
        try:
            start = monotonic()
            client.request("POST", "/_local/plan", json.dumps({"question": question}),
                           {"Origin": f"http://127.0.0.1:{port}", "Content-Type":"application/json",
                            "X-ImmuneMesh":"review"})
            response = client.getresponse()
            if response.status != 200:
                raise RuntimeError(f"Local advisor returned HTTP {response.status}")
            data = json.loads(response.read())
            plan = validate(data["plan"])
            results.append({"question": question, "expected": expected, **plan,
                            "milliseconds": round(1000 * (monotonic() - start))})
        finally:
            client.close()
    return {"engine": data["engine"], "valid": len(results),
            "matched": sum(r["intent"] == r["expected"] for r in results), "results": results}


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--port", type=int, default=8768)
    print(json.dumps(evaluate(parser.parse_args().port), indent=2))
