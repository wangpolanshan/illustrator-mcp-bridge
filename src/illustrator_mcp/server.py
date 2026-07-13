"""MCP tools for the Illustrator CEP bridge."""

from __future__ import annotations

import asyncio
import json
import os
from pathlib import Path
from typing import Any

import mcp.server.stdio
import mcp.types as types
from mcp.server import NotificationOptions, Server
from mcp.server.models import InitializationOptions

from .bridge import BridgeServer


server = Server("illustrator-mcp-bridge")
bridge: BridgeServer | None = None


def _require_bridge() -> BridgeServer:
    if bridge is None:
        raise RuntimeError("Bridge server is not initialized")
    return bridge


def _text(payload: dict[str, Any]) -> list[types.TextContent]:
    return [types.TextContent(type="text", text=json.dumps(payload, ensure_ascii=False, indent=2))]


@server.list_tools()
async def handle_list_tools() -> list[types.Tool]:
    return [
        types.Tool(
            name="health_check",
            description="Check the local MCP service and Illustrator CEP panel connection.",
            inputSchema={"type": "object", "properties": {}},
        ),
        types.Tool(
            name="run_script",
            description="Run trusted ExtendScript in the active Illustrator document.",
            inputSchema={
                "type": "object",
                "properties": {
                    "code": {"type": "string", "maxLength": 1_000_000},
                    "timeoutSeconds": {"type": "number", "minimum": 1, "maximum": 120},
                },
                "required": ["code"],
            },
        ),
        types.Tool(
            name="validate_document",
            description="Inspect the Illustrator DOM and validate objects, layers, text, and dimensions.",
            inputSchema={
                "type": "object",
                "properties": {
                    "rules": {"type": "object"},
                    "timeoutSeconds": {"type": "number", "minimum": 1, "maximum": 120},
                },
            },
        ),
        types.Tool(
            name="run_and_validate",
            description="Run generation, independent DOM validation, and optional SVG export verification.",
            inputSchema={
                "type": "object",
                "properties": {
                    "code": {"type": "string", "maxLength": 1_000_000},
                    "rules": {"type": "object"},
                    "exportSvg": {"type": "boolean"},
                    "path": {"type": "string", "maxLength": 500},
                    "timeoutSeconds": {"type": "number", "minimum": 1, "maximum": 120},
                },
                "required": ["code"],
            },
        ),
        types.Tool(
            name="export_preview",
            description="Export and verify the current Illustrator document as an SVG preview.",
            inputSchema={
                "type": "object",
                "properties": {"path": {"type": "string", "maxLength": 500}},
            },
        ),
    ]


def _number(arguments: dict[str, Any], name: str, default: float) -> float:
    value = arguments.get(name, default)
    return float(value) if isinstance(value, (int, float)) else default


def _optional_path(arguments: dict[str, Any]) -> str | None:
    path = arguments.get("path", "")
    if not isinstance(path, str) or len(path) > 500:
        return None
    if path and not path.lower().endswith(".svg"):
        return None
    return path


@server.call_tool()
async def handle_call_tool(
    name: str, arguments: dict[str, Any] | None
) -> list[types.TextContent]:
    args = arguments or {}
    active_bridge = _require_bridge()
    timeout = max(1.0, min(120.0, _number(args, "timeoutSeconds", 30.0)))

    if name == "health_check":
        connected = active_bridge.state.cep_connected()
        return _text(
            {
                "ok": connected,
                "serverOk": True,
                "cepConnected": connected,
                "bridge": active_bridge.address,
                "lastHeartbeat": active_bridge.state.last_heartbeat or None,
                "message": (
                    "Illustrator CEP 已连接"
                    if connected
                    else "MCP Server 已启动，但 Illustrator CEP 未连接"
                ),
            }
        )

    if name == "run_script":
        code = args.get("code")
        if not isinstance(code, str) or not code.strip():
            return _text({"ok": False, "error": "code must be a non-empty string"})
        result = await asyncio.to_thread(
            active_bridge.state.enqueue, "run_script", {"code": code}, timeout
        )
        return _text(result)

    if name == "validate_document":
        rules = args.get("rules", {})
        if not isinstance(rules, dict):
            return _text({"ok": False, "error": "rules must be an object"})
        result = await asyncio.to_thread(
            active_bridge.state.enqueue, "validate_document", {"rules": rules}, timeout
        )
        return _text(result)

    if name == "run_and_validate":
        code = args.get("code")
        rules = args.get("rules", {})
        path = _optional_path(args)
        if not isinstance(code, str) or not code.strip():
            return _text({"ok": False, "error": "code must be a non-empty string"})
        if not isinstance(rules, dict):
            return _text({"ok": False, "error": "rules must be an object"})
        if path is None:
            return _text({"ok": False, "error": "path must be empty or end with .svg"})
        result = await asyncio.to_thread(
            active_bridge.state.enqueue,
            "run_and_validate",
            {
                "code": code,
                "rules": rules,
                "exportSvg": bool(args.get("exportSvg", True)),
                "path": path,
            },
            timeout,
        )
        return _text(result)

    if name == "export_preview":
        path = _optional_path(args)
        if path is None:
            return _text({"ok": False, "error": "path must be empty or end with .svg"})
        result = await asyncio.to_thread(
            active_bridge.state.enqueue, "export_preview", {"path": path}, timeout
        )
        return _text(result)

    return _text({"ok": False, "error": f"Unknown tool: {name}"})


def _load_local_config() -> dict[str, Any]:
    local_app_data = os.environ.get("LOCALAPPDATA")
    if not local_app_data:
        return {}
    path = Path(local_app_data) / "IllustratorMCP" / "config.json"
    try:
        value = json.loads(path.read_text(encoding="utf-8-sig"))
    except (OSError, UnicodeDecodeError, json.JSONDecodeError):
        return {}
    return value if isinstance(value, dict) else {}


def _runtime_settings() -> tuple[int, str]:
    local_config = _load_local_config()
    raw_port = os.environ.get("ILLUSTRATOR_MCP_PORT", local_config.get("port", 8765))
    try:
        port = int(raw_port)
    except (TypeError, ValueError) as error:
        raise RuntimeError("ILLUSTRATOR_MCP_PORT 必须是整数") from error
    if not 1024 <= port <= 65535:
        raise RuntimeError("ILLUSTRATOR_MCP_PORT 必须位于 1024-65535")

    token = os.environ.get("ILLUSTRATOR_MCP_TOKEN") or local_config.get("token")
    if not isinstance(token, str) or len(token) < 32:
        raise RuntimeError("缺少安全令牌，请先运行 scripts\\install.ps1")
    return port, token


async def _run() -> None:
    global bridge
    loop = asyncio.get_running_loop()
    port, token = _runtime_settings()
    bridge = BridgeServer(loop, port, token)
    bridge.start()
    try:
        async with mcp.server.stdio.stdio_server() as (read_stream, write_stream):
            await server.run(
                read_stream,
                write_stream,
                InitializationOptions(
                    server_name="illustrator-mcp-bridge",
                    server_version="0.2.0",
                    capabilities=server.get_capabilities(
                        notification_options=NotificationOptions(), experimental_capabilities={}
                    ),
                ),
            )
    finally:
        bridge.close()


def main() -> None:
    asyncio.run(_run())


if __name__ == "__main__":
    main()
