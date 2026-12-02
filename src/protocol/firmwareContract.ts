/**
 * Isolated ESP32-WROOM-DA Firmware Protocol Contract Configuration.
 *
 * All values marked verified: false are PLACEHOLDERS from the initial
 * scaffold and MUST NOT be treated as working hardware contracts.
 * See docs/FIRMWARE_CONTRACT_CHECKLIST.md for the required specifications.
 */

export interface BleContractConfig {
  verified: boolean;
  serviceUuid: string;
  characteristics: {
    deviceInfo: string;
    command: string;
    response: string;
    event: string;
    provision: string;
    otaCtrl: string;
  };
  advertisedNamePrefix: string;
}

export interface LanContractConfig {
  verified: boolean;
  mdnsServiceType: string; // '_nexus._tcp'
  commandPath: string;
  wsPath: string;
  healthPath: string | null;
  requiresTls: boolean;
}

export interface HmacContractConfig {
  verified: boolean;
  algorithm: 'HMAC-SHA256' | null;
  canonicalFormat: string | null;
  timestampUnit: 'ms' | 's' | null;
  signatureEncoding: 'hex' | 'base64' | null;
}

export const FIRMWARE_CONTRACT = {
  ble: {
    verified: false,
    serviceUuid: '0000AAA0-0000-1000-8000-00805F9B34FB',
    characteristics: {
      deviceInfo: '0000AAA1-0000-1000-8000-00805F9B34FB',
      command: '0000AAA2-0000-1000-8000-00805F9B34FB',
      response: '0000AAA3-0000-1000-8000-00805F9B34FB',
      event: '0000AAA4-0000-1000-8000-00805F9B34FB',
      provision: '0000AAA5-0000-1000-8000-00805F9B34FB',
      otaCtrl: '0000AAA6-0000-1000-8000-00805F9B34FB',
    },
    advertisedNamePrefix: 'NEXUS-',
  } satisfies BleContractConfig,

  lan: {
    verified: false,
    mdnsServiceType: '_nexus._tcp',
    commandPath: '/v1/command',
    wsPath: '/v1/ws',
    healthPath: null,
    requiresTls: false,
  } satisfies LanContractConfig,

  hmac: {
    verified: false,
    algorithm: null,
    canonicalFormat: null,
    timestampUnit: null,
    signatureEncoding: null,
  } satisfies HmacContractConfig,
} as const;

export function isBleContractVerified(): boolean {
  return FIRMWARE_CONTRACT.ble.verified;
}

export function isLanContractVerified(): boolean {
  return FIRMWARE_CONTRACT.lan.verified;
}

export function isHmacContractVerified(): boolean {
  return FIRMWARE_CONTRACT.hmac.verified;
}

export function getContractBlockers(): string[] {
  const blockers: string[] = [];
  if (!FIRMWARE_CONTRACT.ble.verified) {
    blockers.push('BLE GATT service/characteristic UUIDs and pairing procedure are unverified.');
  }
  if (!FIRMWARE_CONTRACT.lan.verified) {
    blockers.push('LAN HTTP/WebSocket endpoints and mDNS TXT schema are unverified.');
  }
  if (!FIRMWARE_CONTRACT.hmac.verified) {
    blockers.push('HMAC signing specification and key exchange are unverified.');
  }
  return blockers;
}
