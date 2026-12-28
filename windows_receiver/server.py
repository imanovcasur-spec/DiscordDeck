#!/usr/bin/env python3
"""Discord Deck local receiver. Wi-Fi/USB HTTP needs only Python's standard library."""
from __future__ import annotations

import argparse
import ctypes
import json
import os
import secrets
import socket
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

ROOT = Path(__file__).resolve().parent
WEB_ROOT = ROOT.parent / "web"
DEFAULT_PORT = 8765
ACTIONS = {"mute", "deafen", "camera", "stream", "soundboard", "disconnect", "ptt"}
ACTIVE_PTT: set[str] = set()
ACTIVE_LOCK = threading.Lock()
TOKEN = ""
DRY_RUN = False

VK = {
    "CTRL": 0x11, "CONTROL": 0x11, "SHIFT": 0x10, "ALT": 0x12,
    "WIN": 0x5B, "LWIN": 0x5B, "RWIN": 0x5C,
    "SPACE": 0x20, "TAB": 0x09, "ENTER": 0x0D, "RETURN": 0x0D,
    "ESC": 0x1B, "ESCAPE": 0x1B, "BACKSPACE": 0x08, "DELETE": 0x2E,
    "INSERT": 0x2D, "HOME": 0x24, "END": 0x23, "PAGEUP": 0x21,
    "PAGEDOWN": 0x22, "UP": 0x26, "DOWN": 0x28, "LEFT": 0x25,
    "RIGHT": 0x27, "CAPSLOCK": 0x14,
}
for _i in range(1, 25):
    VK[f"F{_i}"] = 0x70 + _i - 1


def parse_hotkey(value: str) -> list[str]:
    """Validate and normalize a human-readable shortcut such as Ctrl+Shift+M."""
    if not isinstance(value, str) or not value.strip():
        raise ValueError("hotkey must be a non-empty string")
    tokens = [part.strip().upper() for part in value.split("+") if part.strip()]
    if not tokens or len(tokens) > 5:
        raise ValueError("hotkey must contain 1-5 keys")
    normalized: list[str] = []
    for token in tokens:
        if token in VK or (len(token) == 1 and token.isalnum()):
            normalized.append(token)
        else:
            raise ValueError(f"unsupported key: {token}")
    if len(set(normalized)) != len(normalized):
        raise ValueError("duplicate keys are not allowed")
    return normalized


def _key_vk(token: str) -> int:
    token = token.upper()
    if token in VK:
        return VK[token]
    if len(token) == 1 and token.isalpha():
        return ord(token)
    if len(token) == 1 and token.isdigit():
        return ord(token)
    raise ValueError(f"unsupported key: {token}")


def _win_send(keys: list[str], down: bool = True) -> None:
    if os.name != "nt":
        raise RuntimeError("Keyboard injection is available only on Windows")

    ULONG_PTR = ctypes.c_ulonglong if ctypes.sizeof(ctypes.c_void_p) == 8 else ctypes.c_ulong

    class KEYBDINPUT(ctypes.Structure):
        _fields_ = [("wVk", ctypes.c_ushort), ("wScan", ctypes.c_ushort),
                    ("dwFlags", ctypes.c_ulong), ("time", ctypes.c_ulong),
                    ("dwExtraInfo", ULONG_PTR)]

    class MOUSEINPUT(ctypes.Structure):
        _fields_ = [("dx", ctypes.c_long), ("dy", ctypes.c_long),
                    ("mouseData", ctypes.c_ulong), ("dwFlags", ctypes.c_ulong),
                    ("time", ctypes.c_ulong), ("dwExtraInfo", ULONG_PTR)]

    class HARDWAREINPUT(ctypes.Structure):
        _fields_ = [("uMsg", ctypes.c_ulong), ("wParamL", ctypes.c_ushort),
                    ("wParamH", ctypes.c_ushort)]

    class INPUT_UNION(ctypes.Union):
        _fields_ = [("ki", KEYBDINPUT), ("mi", MOUSEINPUT), ("hi", HARDWAREINPUT)]

    class INPUT(ctypes.Structure):
        _anonymous_ = ("union",)
        _fields_ = [("type", ctypes.c_ulong), ("union", INPUT_UNION)]

    user32 = ctypes.WinDLL("user32", use_last_error=True)
    user32.MapVirtualKeyW.argtypes = [ctypes.c_uint, ctypes.c_uint]
    user32.MapVirtualKeyW.restype = ctypes.c_uint
    user32.SendInput.argtypes = [ctypes.c_uint, ctypes.POINTER(INPUT), ctypes.c_int]
    user32.SendInput.restype = ctypes.c_uint

    KEYEVENTF_KEYUP = 0x0002
    KEYEVENTF_SCANCODE = 0x0008
    KEYEVENTF_EXTENDEDKEY = 0x0001
    MAPVK_VK_TO_VSC_EX = 4
    extended = {0x5B, 0x5C, 0x2E, 0x2D, 0x24, 0x23, 0x21, 0x22, 0x26, 0x28, 0x25, 0x27}

    seq = keys if down else list(reversed(keys))
    inputs = (INPUT * len(seq))()
    for index, token in enumerate(seq):
        vk = _key_vk(token)
        scan = user32.MapVirtualKeyW(vk, MAPVK_VK_TO_VSC_EX) & 0xFF
        if not scan:
            raise RuntimeError(f"Windows could not map key {token} to a scan code")
        flags = KEYEVENTF_SCANCODE
        if vk in extended:
            flags |= KEYEVENTF_EXTENDEDKEY
        if not down:
            flags |= KEYEVENTF_KEYUP
        inputs[index].type = 1  # INPUT_KEYBOARD
        inputs[index].ki = KEYBDINPUT(0, scan, flags, 0, 0)

    sent = user32.SendInput(len(seq), inputs, ctypes.sizeof(INPUT))
    if sent != len(seq):
        err = ctypes.get_last_error()
        raise OSError(err, f"SendInput inserted {sent}/{len(seq)} keyboard events")


def send_key_down(hotkey: str) -> None:
    keys = parse_hotkey(hotkey)
    if DRY_RUN:
        print(f"[DRY-RUN] KEY DOWN { '+'.join(keys) }", flush=True)
        return
    _win_send(keys, True)


def send_key_up(hotkey: str) -> None:
    keys = parse_hotkey(hotkey)
    if DRY_RUN:
        print(f"[DRY-RUN] KEY UP   { '+'.join(keys) }", flush=True)
        return
    _win_send(keys, False)


def trigger(payload: dict[str, Any]) -> dict[str, Any]:
    action = payload.get("action")
    if action not in ACTIONS:
        raise ValueError("action must be one of: " + ", ".join(sorted(ACTIONS)))
    hotkey = payload.get("hotkey", "V" if action == "ptt" else "")
    keys = parse_hotkey(hotkey)
    normalized = "+".join(keys)

    if action == "ptt":
        state = payload.get("state")
        if state not in ("down", "up"):
            raise ValueError("PTT requires state='down' or state='up'")
        with ACTIVE_LOCK:
            if state == "down" and normalized not in ACTIVE_PTT:
                send_key_down(normalized)
                ACTIVE_PTT.add(normalized)
            elif state == "up" and normalized in ACTIVE_PTT:
                send_key_up(normalized)
                ACTIVE_PTT.discard(normalized)
        return {"ok": True, "action": action, "state": state, "hotkey": normalized}

    if payload.get("state") in ("down", "up"):
        if payload["state"] == "down":
            send_key_down(normalized)
        else:
            send_key_up(normalized)
    else:
        # A tap is one atomic key-down/key-up sequence.
        if DRY_RUN:
            print(f"[DRY-RUN] TAP {normalized}", flush=True)
        else:
            send_key_down(normalized)
            time.sleep(0.035)
            send_key_up(normalized)
    return {"ok": True, "action": action, "hotkey": normalized}


class Handler(BaseHTTPRequestHandler):
    server_version = "DiscordDeck/1.0"

    def log_message(self, fmt: str, *args: Any) -> None:
        print(f"[{self.log_date_time_string()}] {self.address_string()} {fmt % args}")

    def _headers(self, status: int = 200, content_type: str = "application/json; charset=utf-8") -> None:
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type, X-DiscordDeck-Token")
        self.send_header("Cache-Control", "no-store")
        self.end_headers()

    def _json(self, status: int, data: dict[str, Any]) -> None:
        raw = json.dumps(data, ensure_ascii=False).encode("utf-8")
        self._headers(status)
        self.wfile.write(raw)

    def do_OPTIONS(self) -> None:
        self._headers(204)

    def do_GET(self) -> None:
        path = urlparse(self.path).path
        if path == "/ping":
            self._json(200, {"ok": True, "service": "Discord Deck", "version": "1.0.0", "platform": sys.platform})
            return
        if path == "/" or path == "/index.html" or path.startswith("/icons/") or path in ("/manifest.json", "/sw.js", "/styles.css", "/app.js"):
            self._serve_web(path)
            return
        self._json(404, {"ok": False, "error": "not found"})

    def _serve_web(self, path: str) -> None:
        relative = "index.html" if path == "/" else path.lstrip("/")
        target = (WEB_ROOT / relative).resolve()
        if not target.is_relative_to(WEB_ROOT.resolve()) or not target.is_file():
            self._json(404, {"ok": False, "error": "file not found"})
            return
        content_types = {".html": "text/html; charset=utf-8", ".js": "application/javascript; charset=utf-8",
                         ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8",
                         ".svg": "image/svg+xml", ".png": "image/png"}
        data = target.read_bytes()
        self._headers(200, content_types.get(target.suffix.lower(), "application/octet-stream"))
        self.wfile.write(data)

    def do_POST(self) -> None:
        if urlparse(self.path).path != "/trigger":
            self._json(404, {"ok": False, "error": "not found"})
            return
        if not secrets.compare_digest(self.headers.get("X-DiscordDeck-Token", ""), TOKEN):
            self._json(401, {"ok": False, "error": "unauthorized: enter the receiver token shown in the PC console"})
            return
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if length <= 0 or length > 16_384:
                raise ValueError("request body must be between 1 and 16384 bytes")
            payload = json.loads(self.rfile.read(length).decode("utf-8"))
            if not isinstance(payload, dict):
                raise ValueError("JSON body must be an object")
            result = trigger(payload)
            self._json(200, result)
        except (ValueError, UnicodeDecodeError, json.JSONDecodeError) as exc:
            self._json(400, {"ok": False, "error": str(exc)})
        except Exception as exc:
            self._json(500, {"ok": False, "error": str(exc)})


class ReceiverServer(ThreadingHTTPServer):
    allow_reuse_address = True
    daemon_threads = True


def start_bluetooth_com_listener(port_name: str) -> None:
    """Optional SPP listener through a Windows incoming virtual COM port (pyserial)."""
    try:
        import serial  # type: ignore
    except ImportError:
        print("[Bluetooth] pyserial is not installed. For Bluetooth SPP only run: py -m pip install pyserial")
        return

    def worker() -> None:
        while True:
            try:
                print(f"[Bluetooth] Opening incoming SPP port {port_name} at 9600 baud...")
                with serial.Serial(port_name, 9600, timeout=1) as connection:
                    print(f"[Bluetooth] Connected on {port_name}")
                    buffer = b""
                    while True:
                        chunk = connection.read(1024)
                        if not chunk:
                            continue
                        buffer += chunk
                        while b"\n" in buffer:
                            line, buffer = buffer.split(b"\n", 1)
                            try:
                                trigger(json.loads(line.decode("utf-8")))
                            except Exception as exc:
                                print(f"[Bluetooth] Invalid command: {exc}")
            except Exception as exc:
                print(f"[Bluetooth] {exc}; retrying in 3 seconds")
                time.sleep(3)

    threading.Thread(target=worker, name="Bluetooth-SPP", daemon=True).start()


def main() -> int:
    global TOKEN, DRY_RUN
    parser = argparse.ArgumentParser(description="Discord Deck Windows receiver")
    parser.add_argument("--host", default="0.0.0.0", help="bind address (default: all LAN interfaces)")
    parser.add_argument("--port", type=int, default=DEFAULT_PORT)
    parser.add_argument("--token", default=os.environ.get("DISCORD_DECK_TOKEN", ""), help="shared app token; otherwise generated at startup")
    parser.add_argument("--bluetooth-com", default=os.environ.get("DISCORD_DECK_COM", ""), help="optional incoming Bluetooth SPP COM port, e.g. COM6")
    parser.add_argument("--dry-run", action="store_true", help="log key events without injecting them (for development)")
    args = parser.parse_args()
    DRY_RUN = args.dry_run
    TOKEN = args.token.strip() or secrets.token_urlsafe(18)

    if args.bluetooth_com:
        if os.name != "nt":
            print("Bluetooth COM listener is supported only on Windows.")
        else:
            start_bluetooth_com_listener(args.bluetooth_com)

    server = ReceiverServer((args.host, args.port), Handler)
    print("\nDiscord Deck receiver is running.")
    print(f"HTTP:      http://{args.host}:{args.port}")
    print(f"Health:    http://127.0.0.1:{args.port}/ping")
    print(f"APP TOKEN: {TOKEN}")
    print("Enter this token in the Android app's Connection settings.")
    print("Keep this window open. Press Ctrl+C to stop.\n")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nStopping Discord Deck...")
    finally:
        with ACTIVE_LOCK:
            for key in list(ACTIVE_PTT):
                try:
                    send_key_up(key)
                except Exception:
                    pass
            ACTIVE_PTT.clear()
        server.server_close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
