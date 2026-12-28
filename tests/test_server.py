import importlib.util
import unittest
from pathlib import Path

SERVER = Path(__file__).resolve().parents[1] / "windows_receiver" / "server.py"
spec = importlib.util.spec_from_file_location("discord_deck_server", SERVER)
server = importlib.util.module_from_spec(spec)
assert spec.loader is not None
spec.loader.exec_module(server)


class HotkeyTests(unittest.TestCase):
    def test_default_shortcuts_parse(self):
        for value in ("Ctrl+Shift+M", "Ctrl+Shift+D", "Ctrl+Shift+C", "Ctrl+Shift+S", "Ctrl+Shift+B", "Ctrl+Shift+K", "V"):
            self.assertTrue(server.parse_hotkey(value))

    def test_named_and_function_keys_parse(self):
        self.assertEqual(server.parse_hotkey("Alt+F4"), ["ALT", "F4"])
        self.assertEqual(server.parse_hotkey("Ctrl+PageUp"), ["CTRL", "PAGEUP"])

    def test_reject_unknown_or_duplicate_key(self):
        with self.assertRaises(ValueError):
            server.parse_hotkey("Ctrl+NoSuchKey")
        with self.assertRaises(ValueError):
            server.parse_hotkey("Ctrl+Ctrl+M")


class TriggerTests(unittest.TestCase):
    def setUp(self):
        server.DRY_RUN = True
        server.ACTIVE_PTT.clear()

    def tearDown(self):
        server.ACTIVE_PTT.clear()
        server.DRY_RUN = False

    def test_tap_command(self):
        result = server.trigger({"action": "mute", "hotkey": "Ctrl+Shift+M", "mode": "tap"})
        self.assertTrue(result["ok"])
        self.assertEqual(result["action"], "mute")

    def test_ptt_down_and_up(self):
        down = server.trigger({"action": "ptt", "hotkey": "V", "state": "down"})
        self.assertEqual(down["state"], "down")
        self.assertIn("V", server.ACTIVE_PTT)
        up = server.trigger({"action": "ptt", "hotkey": "V", "state": "up"})
        self.assertEqual(up["state"], "up")
        self.assertNotIn("V", server.ACTIVE_PTT)

    def test_ptt_requires_state(self):
        with self.assertRaises(ValueError):
            server.trigger({"action": "ptt", "hotkey": "V"})

    def test_unknown_action_rejected(self):
        with self.assertRaises(ValueError):
            server.trigger({"action": "launch", "hotkey": "Win+R"})


if __name__ == "__main__":
    unittest.main()
