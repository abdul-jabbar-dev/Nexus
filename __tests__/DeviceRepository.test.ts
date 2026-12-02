const mockStorage = new Map<string, string>();
const mockKeychain = new Map<string, string>();

jest.mock('@react-native-async-storage/async-storage', () => ({
  getItem: jest.fn(async (key: string) => mockStorage.get(key) ?? null),
  setItem: jest.fn(async (key: string, val: string) => {
    mockStorage.set(key, val);
  }),
  removeItem: jest.fn(async (key: string) => {
    mockStorage.delete(key);
  }),
}));

jest.mock('react-native-keychain', () => ({
  ACCESSIBLE: { AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 'AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY' },
  setGenericPassword: jest.fn(async (user: string, pass: string, opts?: { service?: string }) => {
    mockKeychain.set(opts?.service ?? user, pass);
    return true;
  }),
  getGenericPassword: jest.fn(async (opts?: { service?: string }) => {
    const key = opts?.service ?? '';
    const pass = mockKeychain.get(key);
    return pass ? { username: 'user', password: pass } : false;
  }),
  resetGenericPassword: jest.fn(async (opts?: { service?: string }) => {
    mockKeychain.delete(opts?.service ?? '');
    return true;
  }),
}));

jest.mock('react-native-ble-plx', () => ({
  BleManager: jest.fn().mockImplementation(() => ({
    state: jest.fn().mockResolvedValue('PoweredOn'),
    onStateChange: jest.fn(() => ({ remove: jest.fn() })),
    startDeviceScan: jest.fn(),
    stopDeviceScan: jest.fn(),
  })),
  State: { PoweredOn: 'PoweredOn' },
}));

import { useDeviceStore } from '../src/data/DeviceRepository';
import { getDeviceCredentials, saveDeviceCredentials } from '../src/data/CredentialStorage';
import { saveDeviceRegistry } from '../src/data/DeviceStorage';
import { UNKNOWN_CAPABILITIES } from '../src/types/capabilities';
import { EMPTY_CACHED_CONFIGURATION } from '../src/types/configuration';

describe('DeviceRepository multi-device persistence & disconnect vs forget', () => {
  beforeEach(async () => {
    mockStorage.clear();
    mockKeychain.clear();
    useDeviceStore.setState({
      hydrated: false,
      devices: {},
      connections: {},
      selectedDeviceId: null,
      lastError: null,
    });
  });

  it('hydrates saved devices, preserves record on disconnect, and deletes on forgetDevice', async () => {
    await saveDeviceRegistry({
      'nexus-1': {
        deviceId: 'nexus-1',
        deviceName: 'NEXUS-A1',
        displayName: 'Desk Buddy',
        model: 'ESP32-WROOM-DA',
        firmwareVersion: '1.0.0',
        hardwareVersion: null,
        pairedAt: 1000,
        lastConnectedAt: 2000,
        lastSeenAt: 2000,
        saved: true,
        preferredTransport: 'auto',
        bleMetadata: null,
        lanMetadata: null,
        capabilities: { ...UNKNOWN_CAPABILITIES },
        cachedConfig: { ...EMPTY_CACHED_CONFIGURATION },
      },
    });
    await saveDeviceCredentials('nexus-1', {
      deviceToken: 'tok-secret',
      signingKey: 'key-secret',
    });

    await useDeviceStore.getState().hydrate();
    expect(Object.keys(useDeviceStore.getState().devices)).toEqual(['nexus-1']);
    // Secrets must never be stored in Zustand state
    expect(JSON.stringify(useDeviceStore.getState().devices)).not.toContain('tok-secret');

    // Disconnect preserves registry and Keychain credentials
    await useDeviceStore.getState().disconnectDevice('nexus-1');
    expect(useDeviceStore.getState().devices['nexus-1']).toBeDefined();
    expect(await getDeviceCredentials('nexus-1')).toEqual({
      deviceToken: 'tok-secret',
      signingKey: 'key-secret',
    });

    // Forget removes registry and Keychain credentials
    await useDeviceStore.getState().forgetDevice('nexus-1');
    expect(useDeviceStore.getState().devices['nexus-1']).toBeUndefined();
    expect(await getDeviceCredentials('nexus-1')).toBeNull();
  });
});
