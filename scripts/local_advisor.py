"""Optional CPU inference. Only a bounded answer plan can leave this module."""
from http.client import HTTPConnection
import json
import re
from threading import Lock

INTENTS = ["why", "fix", "verify", "evidence", "priority", "summary", "limits", "unknown"]
DETAILS = ["evidence", "why", "fix", "verify", "none"]
FORMAT = {"type": "object", "required": ["intent", "also"], "additionalProperties": False,
          "properties": {"intent": {"type": "string", "enum": INTENTS},
                         "also": {"type": "string", "enum": DETAILS}}}
PROMPT = """Choose the primary intent of a question about a synthetic sign-in review.
why = explain risk or impact. fix = recommend a change. verify = test a fix.
evidence = what was observed. priority = what comes first. summary = counts or overview.
limits = scope or safety. unknown = unrelated. Also choose one useful supporting section.
Return JSON only. Examples:
Why does this matter? {"intent":"why","also":"evidence"}
How do I fix it? {"intent":"fix","also":"verify"}
How can I check it? {"intent":"verify","also":"fix"}
What comes first? {"intent":"priority","also":"evidence"}
Summarize the review. {"intent":"summary","also":"none"}"""


def validate(plan):
    if (type(plan) is not dict or set(plan) != {"intent", "also"}
            or plan["intent"] not in INTENTS or plan["also"] not in DETAILS):
        raise ValueError("Invalid answer plan")
    return plan


def ollama(model, messages):
    request = {"model": model, "messages": messages, "stream": False, "format": FORMAT,
               "options": {"temperature": 0, "num_predict": 64, "num_ctx": 2048, "num_thread": 3}}
    conn = HTTPConnection("127.0.0.1", 11434, timeout=35)
    try:
        conn.request("POST", "/api/chat", json.dumps(request), {"Content-Type": "application/json"})
        reply = conn.getresponse()
        if reply.status != 200:
            raise ValueError("Ollama unavailable")
        raw = reply.read(16385)
        if len(raw) > 16384:
            raise ValueError("Oversized answer")
        data = json.loads(raw)
        if data["done"] is not True or data.get("done_reason", "stop") != "stop" or data["message"].get("tool_calls"):
            raise ValueError("Incomplete answer")
        return data["message"]["content"]
    finally:
        conn.close()


class Advisor:
    def __init__(self, model=None, gguf=None):
        self.lock = Lock()
        if gguf:
            from llama_cpp import Llama
            llm = Llama(model_path=str(gguf), n_ctx=2048, n_threads=3, n_threads_batch=3, verbose=False)
            self.engine = "llama.cpp · " + gguf.name[:60]

            def generate(messages):
                result = llm.create_chat_completion(messages=messages, temperature=0, max_tokens=64,
                                                    response_format={"type": "json_object", "schema": FORMAT})
                choice = result["choices"][0]
                if choice["finish_reason"] != "stop":
                    raise ValueError("Incomplete answer")
                return choice["message"]["content"]
            self.generate = generate
        else:
            if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_.:-]{0,63}", model) or "cloud" in model.lower():
                raise ValueError("Use an installed local Ollama model name")
            self.engine = "Ollama · " + model
            self.generate = lambda messages: ollama(model, messages)

    def __call__(self, payload):
        if type(payload) is not dict or set(payload) != {"question"}:
            raise ValueError("Expected a question")
        question = payload["question"]
        if not isinstance(question, str) or not question.strip() or len(question) > 240:
            raise ValueError("Invalid question")
        if not self.lock.acquire(blocking=False):
            raise RuntimeError("Busy")
        try:
            messages = [{"role": "system", "content": PROMPT}, {"role": "user", "content": question}]
            return {"plan": validate(json.loads(self.generate(messages))), "engine": self.engine}
        finally:
            self.lock.release()
