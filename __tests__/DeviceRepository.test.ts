const mockStorage = new Map<string, string>();
const mockKeychain = new Map<string, string>();
const mockConnectToDevice = jest.fn();
const mockCancelDeviceConnection = jest.fn().mockResolvedValue(undefined);
const mockOnDeviceDisconnected = jest.fn(() => ({ remove: jest.fn() }));
const mockReadCharacteristicForService = jest.fn();
const mockWriteCharacteristicWithResponseForService = jest.fn();
type MockMonitorCallback = (
  error: { message: string } | null,
  characteristic: { value: string } | null,
) => void;
const mockNotificationCallbacks = new Map<string, MockMonitorCallback>();
const mockMonitorCharacteristicForService = jest.fn(
  (_serviceUuid: string, characteristicUuid: string, callback: MockMonitorCallback) => {
    mockNotificationCallbacks.set(characteristicUuid, callback);
    return { remove: jest.fn() };
  },
);
const mockStartDeviceScan = jest.fn();
const mockStopDeviceScan = jest.fn();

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
    startDeviceScan: (...args: unknown[]) => mockStartDeviceScan(...args),
    stopDeviceScan: (...args: unknown[]) => mockStopDeviceScan(...args),
    connectToDevice: (...args: unknown[]) => mockConnectToDevice(...args),
    cancelDeviceConnection: (...args: unknown[]) => mockCancelDeviceConnection(...args),
    onDeviceDisconnected: (...args: unknown[]) => mockOnDeviceDisconnected(...args),
  })),
  State: { PoweredOn: 'PoweredOn' },
}));

import { Buffer } from 'buffer';
import { connectionPool, discoveryManager, useDeviceStore } from '../src/data/DeviceRepository';
import { getDeviceCredentials, saveDeviceCredentials } from '../src/data/CredentialStorage';
import { loadDeviceRegistry, saveDeviceRegistry } from '../src/data/DeviceStorage';
import { UNKNOWN_CAPABILITIES } from '../src/types/capabilities';
import { EMPTY_CACHED_CONFIGURATION } from '../src/types/configuration';

describe('DeviceRepository multi-device persistence, BLE connect & disconnect vs forget', () => {
  beforeEach(async () => {
    mockStorage.clear();
    mockKeychain.clear();
    mockConnectToDevice.mockReset();
    mockReadCharacteristicForService.mockReset();
    mockWriteCharacteristicWithResponseForService.mockReset();
    mockNotificationCallbacks.clear();
    mockMonitorCharacteristicForService.mockClear();
    mockStartDeviceScan.mockReset();
    mockStopDeviceScan.mockReset();
    discoveryManager.reset();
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
        features: [],
        cachedConfig: { ...EMPTY_CACHED_CONFIGURATION },
      },
    });

    await saveDeviceCredentials('nexus-1', {
      deviceToken: 'tok-secret',
      signingKey: 'key-secret',
    });

    await useDeviceStore.getState().hydrate();
    expect(Object.keys(useDeviceStore.getState().devices)).toEqual(['nexus-1']);
    expect(JSON.stringify(useDeviceStore.getState().devices)).not.toContain('tok-secret');

    await useDeviceStore.getState().disconnectDevice('nexus-1');
    expect(useDeviceStore.getState().devices['nexus-1']).toBeDefined();
    expect(await getDeviceCredentials('nexus-1')).toEqual({
      deviceToken: 'tok-secret',
      signingKey: 'key-secret',
    });

    await useDeviceStore.getState().forgetDevice('nexus-1');
    expect(useDeviceStore.getState().devices['nexus-1']).toBeUndefined();
    expect(await getDeviceCredentials('nexus-1')).toBeNull();
  });

  it('migrates feature lists from capability data and strips legacy secrets from the registry', async () => {
    mockStorage.set(
      '@nexus/device_registry_v1',
      JSON.stringify({
        'nexus-legacy': {
          deviceId: 'nexus-legacy',
          deviceName: 'NEXUS-LEGACY',
          displayName: 'Legacy device',
          model: null,
          firmwareVersion: null,
          hardwareVersion: null,
          pairedAt: 1,
          lastConnectedAt: null,
          lastSeenAt: null,
          saved: true,
          preferredTransport: 'auto',
          bleMetadata: null,
          lanMetadata: null,
          features: ['expressions'],
          deviceToken: 'should-not-load',
          signingKey: 'should-not-load-either',
          capabilities: { oled: true, features: ['expressions'] },
          cachedConfig: { ...EMPTY_CACHED_CONFIGURATION },
        },
      }),
    );

    const registry = await loadDeviceRegistry();
    const device = registry.devices['nexus-legacy'];
    expect(device.features).toEqual(['expressions']);
    expect(device.capabilities.features).toEqual(['expressions']);
    expect(JSON.stringify(registry.devices)).not.toContain('should-not-load');

    await useDeviceStore.getState().hydrate();
    expect(mockStorage.get('@nexus/device_registry_v1')).not.toContain('should-not-load');
  });

  it('connects over BLE, verifies device.info via CHAR_DEVICE_INFO fallback, and persists device', async () => {
    const infoPayload = {
      deviceId: 'nexus-f1fa88',
      deviceName: 'NEXUS-F1FA88',
      model: 'ESP32-WROOM-DA',
      firmwareVersion: '0.4.0',
      hardwareVersion: 'revA',
      capabilities: { oled: true, ble: true, wifi: true, touch: true, audio: false },
    };

    mockWriteCharacteristicWithResponseForService.mockImplementation(
      async (_serviceUuid: string, _characteristicUuid: string, encoded: string) => {
        const command = JSON.parse(Buffer.from(encoded, 'base64').toString('utf-8')) as {
          id: string;
          cmd: string;
        };
        const responseCallback = mockNotificationCallbacks.get(
          '0000AAA3-0000-1000-8000-00805F9B34FB',
        );
        const response =
          command.cmd === 'lan.credentials'
            ? {
                v: 1,
                id: command.id,
                ok: false,
                err: { code: 'E_AUTH', msg: 'Pair to enable LAN.' },
              }
            : {
                v: 1,
                id: command.id,
                ok: true,
                p: command.cmd === 'state.get'
                  ? {
                      expression: 'playful',
                      personalityId: 'CALM',
                      wifiConnected: true,
                      ssid: 'NexusNet',
                      ipAddress: '192.168.1.25',
                      batteryPct: 77,
                    }
                  : command.cmd === 'wifi.status'
                    ? { wifiConnected: true, ssid: 'NexusNet', ip: '192.168.1.25', rssi: -48 }
                    : command.cmd === 'battery.get'
                      ? { pct: 77 }
                      : infoPayload,
              };
        responseCallback?.(null, {
          value: Buffer.from(JSON.stringify(response), 'utf-8').toString('base64'),
        });
        return { value: encoded };
      },
    );

    mockConnectToDevice.mockResolvedValue({
      id: 'AA:BB:CC:F1:FA:88',
      requestMTU: jest.fn().mockResolvedValue(undefined),
      discoverAllServicesAndCharacteristics: jest.fn().mockResolvedValue(undefined),
      monitorCharacteristicForService: mockMonitorCharacteristicForService,
      readRSSI: jest.fn().mockResolvedValue({ rssi: -46 }),
      writeCharacteristicWithResponseForService: mockWriteCharacteristicWithResponseForService,
      readCharacteristicForService: mockReadCharacteristicForService.mockResolvedValue({
        value: Buffer.from(JSON.stringify(infoPayload), 'utf-8').toString('base64'),
      }),
    });

    const saved = await useDeviceStore.getState().connectDiscoveredDevice({
      key: 'ble:AA:BB:CC:F1:FA:88',
      verifiedDeviceId: null,
      identityVerified: false,
      displayName: 'NEXUS-F1FA88',
      model: null,
      firmwareVersion: null,
      sources: { ble: true, lan: false },
      ble: {
        peripheralId: 'AA:BB:CC:F1:FA:88',
        advertisedName: 'NEXUS-F1FA88',
        rssi: -52,
        verifiedDeviceId: null,
        model: null,
        firmwareVersion: null,
        serviceUuids: ['0000AAA0-0000-1000-8000-00805F9B34FB'],
        seenAt: Date.now(),
      },
      lan: null,
      lastSeenAt: Date.now(),
    });

    expect(saved.deviceId).toBe('nexus-f1fa88');
    expect(saved.model).toBe('ESP32-WROOM-DA');
    expect(saved.firmwareVersion).toBe('0.4.0');
    expect(saved.capabilities.oled).toBe(true);
    expect(useDeviceStore.getState().selectedDeviceId).toBe('nexus-f1fa88');
    expect(useDeviceStore.getState().devices['nexus-f1fa88']).toBeDefined();
    expect(useDeviceStore.getState().connections['nexus-f1fa88']?.connection).toEqual({
      status: 'online',
      activeTransport: 'ble',
    });
    expect(connectionPool.get('nexus-f1fa88')).toBeDefined();
    expect(useDeviceStore.getState().lastError).toBeNull();
    expect(useDeviceStore.getState().lanSetupHint).toBe('Pair via Save Wi-Fi to enable LAN.');
    expect(useDeviceStore.getState().devices['nexus-f1fa88'].cachedConfig).toMatchObject({
      expression: 'playful',
      personalityId: 'CALM',
      wifiConnected: true,
      wifiSsid: 'NexusNet',
      ipAddress: '192.168.1.25',
      batteryPct: 77,
    });
    expect(useDeviceStore.getState().connections['nexus-f1fa88']?.bleRssi).toBe(-46);

    const eventCallback = mockNotificationCallbacks.get(
      '0000AAA4-0000-1000-8000-00805F9B34FB',
    );
    expect(eventCallback).toBeDefined();
    const emitEvent = (event: string, p: Record<string, unknown>, id: string) => {
      eventCallback?.(null, {
        value: Buffer.from(JSON.stringify({ v: 1, id, event, p }), 'utf-8').toString('base64'),
      });
    };
    emitEvent('expression.changed', { name: 'happy' }, 'evt-expression');
    emitEvent('personality.changed', { personalityId: 'PLAYFUL' }, 'evt-personality');
    emitEvent('preset.changed', { preset: 'CAT' }, 'evt-preset');
    emitEvent('touch', { sensor: 'A', gesture: 'tap' }, 'evt-touch');
    emitEvent('gesture', { sensor: 'B', gesture: 'double_tap' }, 'evt-gesture');
    emitEvent('wifi.changed', { connected: true, ssid: 'NexusNet', ip: '192.168.1.25' }, 'evt-wifi');
    emitEvent('battery.changed', { pct: 82 }, 'evt-battery');

    const liveConfig = useDeviceStore.getState().devices['nexus-f1fa88'].cachedConfig;
    expect(liveConfig.expression).toBe('happy');
    expect(liveConfig.personalityId).toBe('PLAYFUL');
    expect(liveConfig.facePreset).toBe('CAT');
    expect(liveConfig.lastTouch).toMatchObject({ sensor: 'B', gesture: 'double_tap' });
    expect(liveConfig.wifiConnected).toBe(true);
    expect(liveConfig.wifiSsid).toBe('NexusNet');
    expect(liveConfig.ipAddress).toBe('192.168.1.25');
    expect(liveConfig.batteryPct).toBe(82);
    expect(liveConfig.syncedAt).not.toBeNull();
    expect(
      useDeviceStore.getState().connections['nexus-f1fa88']?.lastSyncedAt,
    ).toBe(liveConfig.syncedAt);

    await useDeviceStore.getState().forgetDevice('nexus-f1fa88');
  });

  it('surfaces error and does not save device when device.info verification fails', async () => {
    mockConnectToDevice.mockResolvedValue({
      id: 'AA:BB:CC:00:00:01',
      requestMTU: jest.fn().mockResolvedValue(undefined),
      discoverAllServicesAndCharacteristics: jest.fn().mockResolvedValue(undefined),
      monitorCharacteristicForService: mockMonitorCharacteristicForService,
      writeCharacteristicWithResponseForService:
        mockWriteCharacteristicWithResponseForService.mockRejectedValue(new Error('timeout')),
      readCharacteristicForService: mockReadCharacteristicForService.mockResolvedValue({
        value: Buffer.from(JSON.stringify({ invalid: true }), 'utf-8').toString('base64'),
      }),
    });

    await expect(
      useDeviceStore.getState().connectDiscoveredDevice({
        key: 'ble:AA:BB:CC:00:00:01',
        verifiedDeviceId: null,
        identityVerified: false,
        displayName: 'NEXUS-000001',
        model: null,
        firmwareVersion: null,
        sources: { ble: true, lan: false },
        ble: {
          peripheralId: 'AA:BB:CC:00:00:01',
          advertisedName: 'NEXUS-000001',
          rssi: -60,
          verifiedDeviceId: null,
          model: null,
          firmwareVersion: null,
          serviceUuids: [],
          seenAt: Date.now(),
        },
        lan: null,
        lastSeenAt: Date.now(),
      }),
    ).rejects.toThrow('missing verified deviceId');

    expect(useDeviceStore.getState().lastError).toContain('missing verified deviceId');
    expect(Object.keys(useDeviceStore.getState().devices)).toHaveLength(0);
  });

  it('rediscovers the same NEXUS-XXXXXX peripheral after connectDiscoveredDevice -> forgetDevice', async () => {
    const infoPayload = {
      deviceId: 'nexus-f1fa88',
      deviceName: 'NEXUS-F1FA88',
      model: 'ESP32-WROOM-DA',
      firmwareVersion: '0.4.0',
      capabilities: { oled: true, ble: true },
    };

    mockConnectToDevice.mockResolvedValue({
      id: 'AA:BB:CC:F1:FA:88',
      requestMTU: jest.fn().mockResolvedValue(undefined),
      discoverAllServicesAndCharacteristics: jest.fn().mockResolvedValue(undefined),
      monitorCharacteristicForService: mockMonitorCharacteristicForService,
      writeCharacteristicWithResponseForService:
        mockWriteCharacteristicWithResponseForService.mockRejectedValue(new Error('not ready')),
      readCharacteristicForService: mockReadCharacteristicForService.mockResolvedValue({
        value: Buffer.from(JSON.stringify(infoPayload), 'utf-8').toString('base64'),
      }),
    });

    await useDeviceStore.getState().connectDiscoveredDevice({
      key: 'ble:AA:BB:CC:F1:FA:88',
      verifiedDeviceId: null,
      identityVerified: false,
      displayName: 'NEXUS-F1FA88',
      model: null,
      firmwareVersion: null,
      sources: { ble: true, lan: false },
      ble: {
        peripheralId: 'AA:BB:CC:F1:FA:88',
        advertisedName: 'NEXUS-F1FA88',
        rssi: -52,
        verifiedDeviceId: null,
        model: null,
        firmwareVersion: null,
        serviceUuids: ['0000AAA0-0000-1000-8000-00805F9B34FB'],
        seenAt: Date.now(),
      },
      lan: null,
      lastSeenAt: Date.now(),
    });

    await useDeviceStore.getState().forgetDevice('nexus-f1fa88');
    expect(discoveryManager.getSnapshot().status).toBe('idle');
    expect(discoveryManager.getSnapshot().devices).toHaveLength(0);

    await discoveryManager.refresh(5000);
    const scanCallback = mockStartDeviceScan.mock.calls[0][2];
    scanCallback(null, {
      id: 'AA:BB:CC:F1:FA:88',
      name: 'NEXUS-F1FA88',
      localName: 'NEXUS-F1FA88',
      rssi: -54,
      serviceUUIDs: ['0000AAA0-0000-1000-8000-00805F9B34FB'],
    });

    const snap = discoveryManager.getSnapshot();
    expect(snap.devices).toHaveLength(1);
    expect(snap.devices[0].displayName).toBe('NEXUS-F1FA88');
    expect(snap.devices[0].ble?.peripheralId).toBe('AA:BB:CC:F1:FA:88');
    discoveryManager.stop();
  });

  it('sends preset.set, message.send, settings.set, gesture.set, expression.set, and personality.set with verified payloads', async () => {
    await saveDeviceRegistry({
      'nexus-f1fa88': {
        deviceId: 'nexus-f1fa88',
        deviceName: 'NEXUS-F1FA88',
        displayName: 'NEXUS-F1FA88',
        model: 'ESP32-WROOM-DA',
        firmwareVersion: '0.4.0',
        hardwareVersion: null,
        pairedAt: 1000,
        lastConnectedAt: 2000,
        lastSeenAt: 2000,
        saved: true,
        preferredTransport: 'auto',
        bleMetadata: null,
        lanMetadata: null,
        capabilities: { ...UNKNOWN_CAPABILITIES },
        features: [],
        cachedConfig: { ...EMPTY_CACHED_CONFIGURATION },
      },
    });
    await useDeviceStore.getState().hydrate();

    const mgr = connectionPool.getOrCreate('nexus-f1fa88');
    const sendSpy = jest
      .spyOn(mgr, 'sendCommand')
      .mockResolvedValue({ v: 1, id: '1', ok: true, p: {} });

    useDeviceStore.setState({ lastError: 'stale command error' });
    await useDeviceStore.getState().setExpression('thinking');
    expect(useDeviceStore.getState().lastError).toBeNull();
    expect(sendSpy).toHaveBeenLastCalledWith('expression.set', { expression: 'THINKING' });
    expect(useDeviceStore.getState().devices['nexus-f1fa88'].cachedConfig.expression).toBe(
      'thinking',
    );

    await useDeviceStore.getState().setPersonality('playful');
    expect(sendSpy).toHaveBeenLastCalledWith('personality.set', { personality: 'PLAYFUL' });
    expect(useDeviceStore.getState().devices['nexus-f1fa88'].cachedConfig.personalityId).toBe(
      'PLAYFUL',
    );

    await useDeviceStore.getState().setFacePreset('CAT');
    expect(sendSpy).toHaveBeenLastCalledWith('preset.set', { preset: 'CAT' });
    expect(useDeviceStore.getState().devices['nexus-f1fa88'].cachedConfig.facePreset).toBe('CAT');

    await useDeviceStore.getState().sendInstantMessage('  Hello NEXUS!  ');
    expect(sendSpy).toHaveBeenLastCalledWith('message.send', { text: 'Hello NEXUS!' });

    await useDeviceStore.getState().updateHardwareSettings({ brightness: 50, nightMode: true });
    expect(sendSpy).toHaveBeenLastCalledWith('settings.set', { brightness: 50, nightMode: true });
    expect(useDeviceStore.getState().devices['nexus-f1fa88'].cachedConfig.brightness).toBe(50);
    expect(useDeviceStore.getState().devices['nexus-f1fa88'].cachedConfig.nightMode).toBe(true);

    await useDeviceStore.getState().setGestureProfile('MEDIA');
    expect(sendSpy).toHaveBeenLastCalledWith('gesture.set', { profile: 'MEDIA' });
    expect(useDeviceStore.getState().devices['nexus-f1fa88'].cachedConfig.gestureProfile).toBe(
      'MEDIA',
    );

    // Verify rollback on command failure
    sendSpy.mockRejectedValueOnce(new Error('BLE write failed'));
    await expect(useDeviceStore.getState().setFacePreset('PANDA')).rejects.toThrow(
      'BLE write failed',
    );
    expect(useDeviceStore.getState().devices['nexus-f1fa88'].cachedConfig.facePreset).toBe('CAT');
    expect(useDeviceStore.getState().lastError).toBe('BLE write failed');

    sendSpy.mockRestore();
  });
});
