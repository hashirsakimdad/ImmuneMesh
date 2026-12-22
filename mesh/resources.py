"""Bounded process-local admission and aggregate observability."""
import threading
from contextlib import contextmanager

class Resources:
    def __init__(self, http_limit=32, stream_limit=16):
        self.limits = {"http": http_limit, "stream": stream_limit}
        self.active = dict.fromkeys(self.limits, 0)
        self.peak = self.active.copy()
        self.rejected = self.active.copy()
        self.admitted = self.active.copy()
        self.lock = threading.Lock()

    @contextmanager
    def slot(self, kind):
        with self.lock:
            accepted = self.active[kind] < self.limits[kind]
            if accepted:
                self.active[kind] += 1
                self.admitted[kind] += 1
                self.peak[kind] = max(self.peak[kind], self.active[kind])
            else:
                self.rejected[kind] += 1
        try:
            yield accepted
        finally:
            if accepted:
                with self.lock:
                    self.active[kind] -= 1

    def snapshot(self):
        with self.lock:
            return {kind: {"limit": self.limits[kind], "active": self.active[kind],
                           "peak": self.peak[kind], "admitted": self.admitted[kind],
                           "rejected": self.rejected[kind]} for kind in self.limits}
