import { DeviceCapabilities } from './capabilities';
import { CachedDeviceConfiguration } from './configuration';
import { PreferredTransport } from './connection';

export interface BleDeviceMetadata {
  peripheralId: string;
  advertisedName: string | null;
  rssi: number | null;
  lastSeenAt: number;
}

export interface LanDeviceMetadata {
  ip: string | null;
  port: number | null;
  hostname: string | null;
  baseUrl: string | null;
  serviceName: string | null;
  lastSeenAt: number;
}

/**
 * Persistent saved device record stored in AsyncStorage (no secrets).
 */
export interface SavedDeviceRecord {
  deviceId: string;
  deviceName: string;
  displayName: string;
  model: string | null;
  firmwareVersion: string | null;
  hardwareVersion: string | null;
  pairedAt: number;
  lastConnectedAt: number | null;
  lastSeenAt: number | null;
  saved: true;
  preferredTransport: PreferredTransport;
  bleMetadata: BleDeviceMetadata | null;
  lanMetadata: LanDeviceMetadata | null;
  capabilities: DeviceCapabilities;
  features: string[];
  cachedConfig: CachedDeviceConfiguration;
}

export interface BleDiscoveryCandidate {
  peripheralId: string;
  advertisedName: string | null;
  rssi: number | null;
  verifiedDeviceId: string | null;
  model: string | null;
  firmwareVersion: string | null;
  serviceUuids: string[];
  seenAt: number;
}

export interface LanDiscoveryCandidate {
  ip: string;
  port: number;
  hostname: string | null;
  serviceName: string | null;
  verifiedDeviceId: string | null;
  deviceName: string | null;
  model: string | null;
  firmwareVersion: string | null;
  seenAt: number;
}

/**
 * Unified discovery result displayed in ConnectCompanionScreen.
 * BLE and LAN records are merged ONLY when both carry the same verified firmware Device ID.
 */
export interface DiscoveredDevice {
  key: string;
  verifiedDeviceId: string | null;
  identityVerified: boolean;
  displayName: string;
  model: string | null;
  firmwareVersion: string | null;
  sources: {
    ble: boolean;
    lan: boolean;
  };
  ble: BleDiscoveryCandidate | null;
  lan: LanDiscoveryCandidate | null;
  lastSeenAt: number;
}
