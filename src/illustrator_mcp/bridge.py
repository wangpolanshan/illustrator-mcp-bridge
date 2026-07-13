"""Local HTTP bridge between the MCP process and the Illustrator CEP panel."""

from __future__ import annotations

import asyncio
import json
import queue
import secrets
import threading
import time
import uuid
from dataclasses import dataclass
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any
from urllib.parse import urlparse


HOST = "127.0.0.1"
DEFAULT_PORT = 8765
MAX_BODY_BYTES = 2 * 1024 * 1024
TOKEN_HEADER = "X-Illustrator-MCP-Token"
CEP_HEARTBEAT_MAX_AGE_SECONDS = 3.0


@dataclass
class PendingRequest:
    request_id: str
    kind: str
    payload: dict[str, Any]
    future: asyncio.Future[dict[str, Any]]
    created_at: float


class BridgeState:
    def __init__(self, loop: asyncio.AbstractEventLoop, token: str) -> None:
        self.loop = loop
        self.token = token
        self.commands: queue.Queue[PendingRequest] = queue.Queue()
        self.pending: dict[str, PendingRequest] = {}
        self.lock = threading.Lock()
        self.last_heartbeat = 0.0

    def touch_heartbeat(self) -> None:
        self.last_heartbeat = time.time()

    def cep_connected(self, max_age_seconds: float = CEP_HEARTBEAT_MAX_AGE_SECONDS) -> bool:
        return self.last_heartbeat > 0 and time.time() - self.last_heartbeat <= max_age_seconds

    def enqueue(self, kind: str, payload: dict[str, Any], timeout: float) -> dict[str, Any]:
        future = asyncio.run_coroutine_threadsafe(
            self._enqueue_async(kind, payload, timeout), self.loop
        )
        return future.result(timeout=timeout + 2)

    async def _enqueue_async(
        self, kind: str, payload: dict[str, Any], timeout: float
    ) -> dict[str, Any]:
        request_id = uuid.uuid4().hex
        future: asyncio.Future[dict[str, Any]] = self.loop.create_future()
        request = PendingRequest(request_id, kind, payload, future, time.time())
        with self.lock:
            self.pending[request_id] = request
        self.commands.put(request)
        try:
            return await asyncio.wait_for(future, timeout=timeout)
        finally:
            with self.lock:
                self.pending.pop(request_id, None)

    def next_command(self, wait_seconds: float = 0.8) -> PendingRequest | None:
        deadline = time.monotonic() + wait_seconds
        while True:
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                return None
            try:
                request = self.commands.get(timeout=remaining)
            except queue.Empty:
                return None
            # A timed-out request may still be queued. It must never execute later.
            with self.lock:
                if request.request_id in self.pending:
                    return request

    def complete(self, request_id: str, result: dict[str, Any]) -> bool:
        with self.lock:
            request = self.pending.get(request_id)
        if request is None:
            return False

        def set_result() -> None:
            if not request.future.done():
                request.future.set_result(result)

        self.loop.call_soon_threadsafe(set_result)
        self.touch_heartbeat()
        return True


class BridgeHandler(BaseHTTPRequestHandler):
    state: BridgeState

    def log_message(self, _format: str, *_args: object) -> None:
        return

    def _authorized(self) -> bool:
        return secrets.compare_digest(
            self.headers.get(TOKEN_HEADER, ""), self.state.token
        )

    def _send_json(self, status: HTTPStatus, payload: dict[str, Any]) -> None:
        encoded = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(encoded)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Headers", f"Content-Type, {TOKEN_HEADER}")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()
        self.wfile.write(encoded)

    def do_OPTIONS(self) -> None:  # noqa: N802
        self.send_response(HTTPStatus.NO_CONTENT)
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Headers", f"Content-Type, {TOKEN_HEADER}")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Cache-Control", "no-store")
        self.end_headers()

    def _read_json(self) -> dict[str, Any] | None:
        raw_length = self.headers.get("Content-Length", "0")
        try:
            length = int(raw_length)
        except ValueError:
            return None
        if length < 0 or length > MAX_BODY_BYTES:
            return None
        try:
            payload = json.loads(self.rfile.read(length).decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError):
            return None
        return payload if isinstance(payload, dict) else None

    def do_GET(self) -> None:  # noqa: N802
        path = urlparse(self.path).path
        if path == "/health":
            self._send_json(
                HTTPStatus.OK,
                {
                    "ok": True,
                    "service": "illustrator-mcp-bridge",
                    "cepConnected": self.state.cep_connected(),
                    "cepHeartbeat": self.state.last_heartbeat or None,
                },
            )
            return
        if path != "/bridge/poll" or not self._authorized():
            self._send_json(HTTPStatus.UNAUTHORIZED, {"ok": False, "error": "Unauthorized"})
            return

        self.state.touch_heartbeat()
        command = self.state.next_command()
        if command is None:
            self.send_response(HTTPStatus.NO_CONTENT)
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            return
        self._send_json(
            HTTPStatus.OK,
            {"requestId": command.request_id, "kind": command.kind, "payload": command.payload},
        )

    def do_POST(self) -> None:  # noqa: N802
        path = urlparse(self.path).path
        if path != "/bridge/result" or not self._authorized():
            self._send_json(HTTPStatus.UNAUTHORIZED, {"ok": False, "error": "Unauthorized"})
            return

        payload = self._read_json()
        if payload is None or not isinstance(payload.get("requestId"), str):
            self._send_json(HTTPStatus.BAD_REQUEST, {"ok": False, "error": "Invalid JSON payload"})
            return
        accepted = self.state.complete(payload["requestId"], payload)
        if not accepted:
            self._send_json(HTTPStatus.NOT_FOUND, {"ok": False, "error": "Unknown requestId"})
            return
        self._send_json(HTTPStatus.OK, {"ok": True})


class BridgeServer:
    def __init__(
        self, loop: asyncio.AbstractEventLoop, port: int = DEFAULT_PORT, token: str | None = None
    ) -> None:
        self.token = token or secrets.token_urlsafe(32)
        self.state = BridgeState(loop, self.token)
        handler = type("BoundBridgeHandler", (BridgeHandler,), {"state": self.state})
        self.httpd = ThreadingHTTPServer((HOST, port), handler)
        self.thread = threading.Thread(target=self.httpd.serve_forever, daemon=True)

    @property
    def address(self) -> tuple[str, int]:
        return self.httpd.server_address

    def start(self) -> None:
        self.thread.start()

    def close(self) -> None:
        self.httpd.shutdown()
        self.httpd.server_close()
        self.thread.join(timeout=2)


def build_request(kind: str, payload: dict[str, Any]) -> dict[str, Any]:
    return {"kind": kind, "payload": payload}
