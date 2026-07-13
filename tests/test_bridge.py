from __future__ import annotations

import asyncio
import time
import unittest
from unittest.mock import patch

from illustrator_mcp.bridge import BridgeState, PendingRequest
from illustrator_mcp.server import _optional_path, _runtime_settings


class BridgeStateTests(unittest.TestCase):
    def setUp(self) -> None:
        self.loop = asyncio.new_event_loop()
        self.state = BridgeState(self.loop, "x" * 32)

    def tearDown(self) -> None:
        self.loop.close()

    def test_heartbeat_reports_recent_panel_only(self) -> None:
        self.assertFalse(self.state.cep_connected())
        self.state.touch_heartbeat()
        self.assertTrue(self.state.cep_connected())
        self.state.last_heartbeat = time.time() - 10
        self.assertFalse(self.state.cep_connected())

    def test_stale_command_is_discarded(self) -> None:
        stale = PendingRequest(
            "stale",
            "run_script",
            {"code": "dangerousOldTask()"},
            self.loop.create_future(),
            time.time(),
        )
        self.state.commands.put(stale)
        self.assertIsNone(self.state.next_command(wait_seconds=0.01))

    def test_live_command_is_returned(self) -> None:
        live = PendingRequest(
            "live",
            "validate_document",
            {},
            self.loop.create_future(),
            time.time(),
        )
        self.state.pending[live.request_id] = live
        self.state.commands.put(live)
        self.assertIs(self.state.next_command(wait_seconds=0.01), live)


class ServerValidationTests(unittest.TestCase):
    def test_export_path_requires_svg(self) -> None:
        self.assertEqual(_optional_path({"path": ""}), "")
        self.assertEqual(_optional_path({"path": "C:\\tmp\\preview.svg"}), "C:\\tmp\\preview.svg")
        self.assertIsNone(_optional_path({"path": "C:\\tmp\\preview.png"}))

    def test_runtime_settings_accept_valid_environment(self) -> None:
        with patch.dict(
            "os.environ",
            {"ILLUSTRATOR_MCP_PORT": "9876", "ILLUSTRATOR_MCP_TOKEN": "a" * 32},
            clear=False,
        ):
            self.assertEqual(_runtime_settings(), (9876, "a" * 32))

    def test_runtime_settings_reject_short_token(self) -> None:
        with patch.dict(
            "os.environ",
            {"ILLUSTRATOR_MCP_PORT": "8765", "ILLUSTRATOR_MCP_TOKEN": "short"},
            clear=False,
        ):
            with self.assertRaises(RuntimeError):
                _runtime_settings()


if __name__ == "__main__":
    unittest.main()
