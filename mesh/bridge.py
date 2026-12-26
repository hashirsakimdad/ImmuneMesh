"""Single-report, write-only WebSocket for the optional loopback extension."""
import asyncio
from fastapi import WebSocket, WebSocketDisconnect
from .protocol import StorageUnavailable, check, unique_json, ProtocolError, matches


async def message(ws):
    frame = await asyncio.wait_for(ws.receive(), 5)
    raw = frame.get("text")
    check(raw is not None and len(raw.encode()) <= 512)
    return unique_json(raw.encode())


def install_bridge(app, mesh, resources):
    @app.websocket("/console/handoff")
    async def handoff(ws: WebSocket):
        origins = ws.headers.getlist("origin")
        if (len(origins) != 1 or not matches(origins[0], r"chrome-extension://[a-p]{32}")
                or len(ws.headers.getlist("host")) != 1 or ws.scope["query_string"]):
            await ws.close(1008)
            return
        with resources.slot("stream") as accepted:
            if not accepted:
                await ws.close(1013)
                return
            await ws.accept()
            try:
                auth = await message(ws)
                if mesh.storage == "postgresql" and not await asyncio.to_thread(mesh.ready):
                    await ws.close(1011)
                    return
                with mesh.lock:
                    deadline = mesh.incidents.redeem(auth, int(mesh.clock()))
                await ws.send_json({"ready":True})
                report = await message(ws)
                with mesh.lock:
                    now = int(mesh.clock())
                    check(now < deadline)
                    mesh.incidents.receive(report, now)
                await ws.send_json({"accepted":True})
                await ws.close()
            except StorageUnavailable:
                await ws.close(1011)
            except (TimeoutError, ProtocolError) as exc:
                await ws.close(1011 if getattr(exc, "status", 0) == 503 else 1008)
            except (WebSocketDisconnect, OSError):
                pass
