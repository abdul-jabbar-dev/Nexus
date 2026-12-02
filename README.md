# NEXUS Companion — React Native Scaffold

This is a Phase 2 starting point, not a finished app. It implements the
architecture from the design doc (ConnectionManager, protocol envelope,
BLE + LAN transports, DeviceRepository, the core screens) with React
Native + TypeScript, matching the "do it in React Native" direction.

## What's real vs proposed

- **Real, working code:** app structure, navigation, state management
  (Zustand), the protocol envelope types, retry/dedup logic, the screen
  layouts and gesture-mapping UI.
- **Firmware integration:** BLE discovery, LAN HTTP, mDNS, and HMAC now use
  the supplied ESP32-WROOM-DA contract. LAN credentials are retrieved over
  BLE and stored in Keychain; LAN endpoint metadata is stored in the device
  registry. Both BLE and LAN links are kept available for hybrid operation.
- **Still firmware-dependent:** gesture action IDs are illustrative; factory
  reset remains intentionally disconnected because there is no reset command.
  - `gesture.set` action IDs (`expression.random`, `music.next`, etc.) are
    illustrative; firmware must define which actions it actually executes.
  - Factory reset is wired to a confirmation dialog only — intentionally
    not connected to any command yet, since a generic reset command does
    not exist in the protocol.

## Setup

This is a bare React Native project (not Expo Go — `react-native-ble-plx`
needs native modules Expo Go cannot load). You'll still need to run RN's
native project generation / link the native folders for your RN version
before `android`/`ios` work, since only the JS/TS source is included here.

```bash
npm install
# Android
npx react-native run-android
```

### Android permissions you'll need in `AndroidManifest.xml`

- `BLUETOOTH_SCAN`, `BLUETOOTH_CONNECT` (Android 12+)
- `ACCESS_FINE_LOCATION` (older Android, required for BLE scan results)
- `CHANGE_WIFI_MULTICAST_STATE` for mDNS discovery
- `NEARBY_WIFI_DEVICES` if you add robot-driven Wi-Fi scan display (Android 13+)
- `INTERNET` and `ACCESS_NETWORK_STATE` for the LAN transport
- A network security config permitting cleartext HTTP to local-network
  addresses only, if you keep plain HTTP for `LanTransport` in testing

## Open decisions (same six as the design doc)

Still need answers before this goes further: ESP32 variant (affects
whether music/A2DP is feasible), battery/audio hardware presence, LAN
security approach (signed HTTP vs local TLS), state-management choice
(this scaffold already picked Zustand — flag if you want otherwise),
multi-device support timing, and sign-off on the GATT/protocol layout
in the design doc.

## Folder structure

```
src/
  protocol/        message envelope, error codes, retry/timeout constants
  connectivity/     BleTransport, LanTransport, ConnectionManager
  data/             DeviceRepository (Zustand store; the only thing screens use)
  screens/          Onboarding, Home, Pet, Gestures, Settings
  components/       PetFace, StatusChip (placeholders for the real design system)
  navigation/        RootNavigator
  theme/            color tokens
```
# Nexus
