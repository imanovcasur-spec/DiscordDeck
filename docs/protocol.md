# Discord Deck command protocol

## HTTP health check

`GET /ping` returns JSON:

```json
{"ok":true,"service":"Discord Deck","version":"1.0.0","platform":"win32"}
```

## HTTP command

`POST /trigger` with headers:

```http
Content-Type: application/json
X-DiscordDeck-Token: <token printed by server>
```

Tap command example:

```json
{"action":"mute","hotkey":"Ctrl+Shift+M","mode":"tap"}
```

PTT press/release examples:

```json
{"action":"ptt","hotkey":"V","mode":"hold","state":"down"}
{"action":"ptt","hotkey":"V","mode":"hold","state":"up"}
```

Allowed action names: `mute`, `deafen`, `camera`, `stream`, `soundboard`, `disconnect`, `ptt`.

Hotkeys accept 1-5 tokens joined by `+`: Ctrl, Shift, Alt, Win, A-Z, 0-9, F1-F24, Space, Tab, Enter, Esc, Backspace, Delete, Insert, Home, End, PageUp, PageDown, and arrow keys.

## Bluetooth SPP framing

The Android client writes one UTF-8 JSON object per line, terminated by `\n`, using the same payload schema as HTTP. Windows COM listener consumes newline-delimited commands. The COM listener uses `9600` baud, 8 data bits, no parity and 1 stop bit (pyserial defaults).

## BLE GATT framing

A compatible external GATT peripheral should expose the service and writable characteristic documented in the top-level README. The characteristic receives one UTF-8 JSON payload terminated by `\n`.
