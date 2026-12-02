# NEXUS Companion — Firmware Protocol Contract Checklist

Status: **REQUIRED BEFORE PRODUCTION BLE / LAN / HMAC IMPLEMENTATION**

No ESP32-WROOM-DA firmware source or frozen protocol specification was found in the workspace. Fill in or confirm each item below from the firmware implementation before replacing the scaffold placeholders.

---

## 1. BLE Service & Characteristic UUIDs — CONFIRMED (BLE Discovery)
Confirmed against ESP32-WROOM-DA Phase 4 BLE GATT Server (`BUILD VERIFIED`). Auth/encryption requirements per characteristic remain pending pairing phase:

| Purpose | Frozen 128-bit UUID | Properties | Auth/Encryption Required |
|---|---|---|---|
| Primary Service | `0000AAA0-0000-1000-8000-00805F9B34FB` | — | — |
| Device Info | `0000AAA1-0000-1000-8000-00805F9B34FB` | `READ` | Pending pairing phase |
| Command | `0000AAA2-0000-1000-8000-00805F9B34FB` | `WRITE` | Pending pairing phase |
| Response | `0000AAA3-0000-1000-8000-00805F9B34FB` | `NOTIFY` | Pending pairing phase |
| Event | `0000AAA4-0000-1000-8000-00805F9B34FB` | `NOTIFY` | Pending pairing phase |
| Wi-Fi Provisioning | `0000AAA5-0000-1000-8000-00805F9B34FB` | `WRITE` | Pending pairing phase |
| OTA Control | `0000AAA6-0000-1000-8000-00805F9B34FB` | `WRITE \| NOTIFY` | Pending pairing phase |

## 2. BLE Advertisement Identification — CONFIRMED (BLE Discovery)
- **Advertised local name / prefix**: `NEXUS-` (format: `NEXUS-XXXXXX`, matching Phase 3 Stable Device ID `nexus-<6-hex-nic-suffix>`).
- **Advertised Service UUID**: `0000AAA0-0000-1000-8000-00805F9B34FB`.
- **Note**: Pairing/encryption, LAN HTTP/mDNS, and HMAC remain pending later firmware phases.

## 3. BLE Pairing & Device Identity Verification
- **Link-layer security**: Does firmware require BLE bonding with LE Secure Connections (Numeric Comparison / Passkey / Just Works)?
- **Application-level identity & auth**: Is there a challenge-response or key-exchange handshake after GATT discovery?
- **Credential provisioning**: How are `deviceToken` and `signingKey` (for LAN HMAC) generated and transferred to the phone during pairing?

## 4. BLE Request / Response / Event Framing & MTU
- **Negotiated MTU** target (scaffold requests `247`).
- **Chunking / framing protocol**: Are JSON envelopes sent raw when `<= MTU - 3`, or is there a framing header (e.g., length prefix, sequence byte, or newline delimiter) for larger payloads?
- **Envelope schema**: Confirm whether firmware implements the proposed `v: 1` JSON envelope (`{ v, id, cmd, p }` / `{ v, id, ok, p|err }` / `{ v, id, event, p }`) in `src/protocol/envelope.ts`.

## 5. Wi-Fi Provisioning
- **Transport**: Dedicated `CHAR_PROVISION` characteristic vs `wifi.set` command over `CHAR_COMMAND`.
- **Payload format**: `{ ssid, password }` JSON or binary TLV?
- **Progress & result**: How does the ESP32 report `connecting` / `connected` (with assigned IP/hostname) / `failed` (bad password, timeout, AP not found)?

## 6. LAN HTTP, WebSocket & mDNS
- **Transport**: Plain HTTP/WS vs local TLS (HTTPS/WSS) and port number(s).
- **mDNS**: Service type (`_nexus._tcp`), instance name format, and TXT record keys (e.g., `id`, `fw`, `v`).
- **HTTP endpoints**: Confirm `POST /v1/command`, health/ping endpoint (e.g., `GET /v1/health` or `device.info`), and any OTA upload endpoint.
- **WebSocket**: Path (`/v1/ws`), authentication mechanism (query param, `Authorization` header, or signed handshake frame), and heartbeat/ping interval.

## 7. HMAC Authentication Specification
- **Algorithm**: HMAC-SHA256 (or other)?
- **Canonical signing string**: Exact order, separator, and fields (e.g., `METHOD\nPATH\nBODY_HASH\nTIMESTAMP\nNONCE`).
- **Body hashing**: Raw body vs SHA-256 hex/base64 digest of body.
- **Headers**: Confirm `Authorization: Bearer <token>`, `X-Nexus-Signature`, `X-Nexus-Timestamp`, `X-Nexus-Nonce`.
- **Timestamp & replay**: Seconds vs milliseconds, clock skew tolerance (e.g., ±30s), nonce uniqueness window.
- **Signature encoding**: Lowercase hex vs base64.
- **Key rotation**: Supported or static per-pairing?

## 8. Supported Commands, Events, OTA & Factory Reset
Confirm which features the ESP32-WROOM-DA firmware actually supports and their exact payloads:
- `device.info` (device ID, model, firmware version, hardware capabilities: battery/audio/touch/OLED)
- `expression.set` / `personality.set` (valid expression & personality IDs)
- `gesture.set` & physical touch events (exact sensor count, gesture IDs, action IDs)
- `battery.get` / `battery.changed` (supported or USB-powered only?)
- `music.control` (if audio is supported on this ESP32-WROOM-DA build)
- `ota.status` / OTA update flow (URL pull vs HTTP upload, signature verification)
- Factory reset command name and confirmation requirements
