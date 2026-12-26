"""Read-only local streams with separate operator and peer authorization."""
import asyncio
import time

from fastapi import WebSocket, WebSocketDisconnect

from .protocol import StorageUnavailable, check, unique_json, ProtocolError


def install_streams(app, mesh, access, resources):
    @app.websocket("/console/stream")
    @app.websocket("/v1/stream")
    async def stream(ws: WebSocket):
        operator = ws.url.path == "/console/stream"
        origins = ws.headers.getlist("origin")
        hosts = ws.headers.getlist("host")
        if (len(hosts) != 1 or ws.scope["query_string"] or
                origins != (["http://" + hosts[0]] if operator else [])):
            await ws.close(1008)
            return
        with resources.slot("stream") as accepted:
            if not accepted:
                await ws.close(1013)
                return
            await serve(ws, operator)

    async def serve(ws, operator):
        await ws.accept()
        name = None
        try:
            message = await asyncio.wait_for(ws.receive(), 5)
            if message["type"] == "websocket.disconnect":
                return
            raw = message.get("text")
            check(raw is not None and len(raw.encode()) <= 4096)
            auth = unique_json(raw.encode())
            if operator:
                check(type(auth) is dict and set(auth) == {"token"})
                access.authorize(auth["token"], ("admin","analyst","viewer"))
            else:
                mesh.command("subscribe", auth)
                name = auth["agentId"]
                epoch = auth["payload"]["consentSeq"]
            previous = None
            heartbeat = 0
            while True:
                if mesh.storage == "postgresql" and not await asyncio.to_thread(mesh.ready):
                    await ws.close(1011)
                    return
                with mesh.lock:
                    now = int(mesh.clock())
                    if operator:
                        role = access.authorize(auth["token"], ("admin","analyst","viewer"))
                        data = mesh.snapshot(role)
                        state = data.copy()
                        state.pop("serverTime")
                    else:
                        peer = mesh.agents.get(name)
                        check(peer and not peer.revoked and peer.read
                              and peer.consent_seq == epoch and now < peer.until)
                        data = state = mesh._aggregate(now)
                if state != previous or time.monotonic() >= heartbeat:
                    await asyncio.wait_for(ws.send_json(data), 3)
                    previous = state
                    heartbeat = time.monotonic() + 10
                try:
                    extra = await asyncio.wait_for(ws.receive(), .25)
                except TimeoutError:
                    continue
                if extra["type"] == "websocket.disconnect":
                    return
                raise ProtocolError("read_only")
        except StorageUnavailable:
            await ws.close(1011)
        except (ProtocolError, TimeoutError):
            await ws.close(1008)
        except (WebSocketDisconnect, OSError):
            return
        finally:
            if name is not None:
                with mesh.lock:
                    mesh.activity.disconnect(name, int(mesh.clock()))
