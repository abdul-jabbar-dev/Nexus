import { EventEnvelope, ResponseEnvelope } from './envelope';
import { DeviceCapabilities, UNKNOWN_CAPABILITIES } from '../types/capabilities';

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function isValidResponseEnvelope(value: unknown): value is ResponseEnvelope {
  if (!isRecord(value)) return false;
  if (typeof value.v !== 'number' || typeof value.id !== 'string' || typeof value.ok !== 'boolean') {
    return false;
  }
  if (value.ok === true) {
    return 'p' in value;
  }
  return isRecord(value.err) && typeof value.err.code === 'string' && typeof value.err.msg === 'string';
}

const SUPPORTED_DEVICE_EVENTS = new Set([
  'expression.changed',
  'personality.changed',
  'preset.changed',
  'touch',
  'gesture',
  'battery.changed',
  'wifi.changed',
]);

export function isValidEventEnvelope(value: unknown): value is EventEnvelope {
  if (!isRecord(value)) return false;
  return (
    typeof value.v === 'number' &&
    typeof value.id === 'string' &&
    typeof value.event === 'string' &&
    SUPPORTED_DEVICE_EVENTS.has(value.event) &&
    'p' in value
  );
}

export function validateLanBaseUrl(baseUrl: string): string {
  let parsed: URL;
  try {
    parsed = new URL(baseUrl);
  } catch {
    throw new Error('LAN: invalid baseUrl format');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`LAN: unsupported protocol "${parsed.protocol}"`);
  }
  if (!parsed.hostname) {
    throw new Error('LAN: missing hostname');
  }
  return parsed.origin;
}

export interface ValidatedDeviceInfo {
  deviceId: string;
  deviceName: string;
  model: string | null;
  firmwareVersion: string | null;
  hardwareVersion: string | null;
  capabilities: DeviceCapabilities;
  features: string[];
}

export function parseDeviceInfoPayload(payload: unknown): ValidatedDeviceInfo {
  if (!isRecord(payload)) {
    throw new Error('Invalid device.info payload: expected object');
  }
  const deviceId = typeof payload.deviceId === 'string' && payload.deviceId.trim() ? payload.deviceId.trim() : null;
  if (!deviceId) {
    throw new Error('Invalid device.info payload: missing verified deviceId');
  }
  const deviceName =
    typeof payload.deviceName === 'string' && payload.deviceName.trim()
      ? payload.deviceName.trim()
      : deviceId;

  const capsRaw = isRecord(payload.capabilities) ? payload.capabilities : null;
  const rawFeatures = Array.isArray(payload.features) ? payload.features : capsRaw?.features;
  const features = Array.isArray(rawFeatures)
    ? rawFeatures.filter((feature): feature is string => typeof feature === 'string')
    : [];
  const capabilities: DeviceCapabilities = capsRaw
    ? {
        oled: typeof capsRaw.oled === 'boolean' ? capsRaw.oled : null,
        touch: typeof capsRaw.touch === 'boolean' ? capsRaw.touch : null,
        touchSensorCount: typeof capsRaw.touchSensorCount === 'number' ? capsRaw.touchSensorCount : null,
        gestures: typeof capsRaw.gestures === 'boolean' ? capsRaw.gestures : null,
        supportedGestures: Array.isArray(capsRaw.supportedGestures)
          ? capsRaw.supportedGestures.filter((g): g is string => typeof g === 'string')
          : null,
        audio: typeof capsRaw.audio === 'boolean' ? capsRaw.audio : null,
        battery: typeof capsRaw.battery === 'boolean' ? capsRaw.battery : null,
        wifi: typeof capsRaw.wifi === 'boolean' ? capsRaw.wifi : null,
        ble: typeof capsRaw.ble === 'boolean' ? capsRaw.ble : null,
        ota: typeof capsRaw.ota === 'boolean' ? capsRaw.ota : null,
        features,
      }
    : { ...UNKNOWN_CAPABILITIES, features };

  return {
    deviceId,
    deviceName,
    model: typeof payload.model === 'string' ? payload.model : null,
    firmwareVersion: typeof payload.firmwareVersion === 'string' ? payload.firmwareVersion : null,
    hardwareVersion: typeof payload.hardwareVersion === 'string' ? payload.hardwareVersion : null,
    capabilities,
    features,
  };
}
