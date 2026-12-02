import AsyncStorage from '@react-native-async-storage/async-storage';
import { UNKNOWN_CAPABILITIES } from '../types/capabilities';
import { SavedDeviceRecord } from '../types/device';

const REGISTRY_KEY = '@nexus/device_registry_v1';
const SELECTED_DEVICE_KEY = '@nexus/selected_device_id_v1';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function stripSecrets(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stripSecrets);
  if (!isRecord(value)) return value;
  return Object.fromEntries(
    Object.entries(value)
      .filter(([key]) => !['deviceToken', 'signingKey', 'token', 'key'].includes(key))
      .map(([key, child]) => [key, stripSecrets(child)]),
  );
}

export interface PersistedRegistrySnapshot {
  devices: Record<string, SavedDeviceRecord>;
  selectedDeviceId: string | null;
}

export async function loadDeviceRegistry(): Promise<PersistedRegistrySnapshot> {
  const [rawRegistry, selectedDeviceId] = await Promise.all([
    AsyncStorage.getItem(REGISTRY_KEY),
    AsyncStorage.getItem(SELECTED_DEVICE_KEY),
  ]);

  let devices: Record<string, SavedDeviceRecord> = {};
  if (rawRegistry) {
    try {
      const parsed = JSON.parse(rawRegistry) as unknown;
      if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
        const sanitized = stripSecrets(parsed);
        if (isRecord(sanitized)) {
          devices = Object.fromEntries(
            Object.entries(sanitized).map(([id, value]) => {
              if (!isRecord(value)) return [id, value as SavedDeviceRecord];
              const cap = isRecord(value.capabilities) ? value.capabilities : {};
              const features = Array.isArray(value.features)
                ? value.features.filter((feature): feature is string => typeof feature === 'string')
                : Array.isArray(cap.features)
                  ? cap.features.filter((feature): feature is string => typeof feature === 'string')
                  : [];
              return [
                id,
                {
                  ...value,
                  features,
                  capabilities: { ...UNKNOWN_CAPABILITIES, ...cap, features },
                } as SavedDeviceRecord,
              ];
            }),
          );
        }
      }
    } catch {
      devices = {};
    }
  }

  return {
    devices,
    selectedDeviceId: selectedDeviceId && devices[selectedDeviceId] ? selectedDeviceId : null,
  };
}

export async function saveDeviceRegistry(devices: Record<string, SavedDeviceRecord>): Promise<void> {
  await AsyncStorage.setItem(REGISTRY_KEY, JSON.stringify(stripSecrets(devices)));
}

export async function saveSelectedDeviceId(deviceId: string | null): Promise<void> {
  if (deviceId === null) {
    await AsyncStorage.removeItem(SELECTED_DEVICE_KEY);
  } else {
    await AsyncStorage.setItem(SELECTED_DEVICE_KEY, deviceId);
  }
}
