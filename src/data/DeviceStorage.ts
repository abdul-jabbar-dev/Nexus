import AsyncStorage from '@react-native-async-storage/async-storage';
import { SavedDeviceRecord } from '../types/device';

const REGISTRY_KEY = '@nexus/device_registry_v1';
const SELECTED_DEVICE_KEY = '@nexus/selected_device_id_v1';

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
        devices = parsed as Record<string, SavedDeviceRecord>;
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
  await AsyncStorage.setItem(REGISTRY_KEY, JSON.stringify(devices));
}

export async function saveSelectedDeviceId(deviceId: string | null): Promise<void> {
  if (deviceId === null) {
    await AsyncStorage.removeItem(SELECTED_DEVICE_KEY);
  } else {
    await AsyncStorage.setItem(SELECTED_DEVICE_KEY, deviceId);
  }
}
