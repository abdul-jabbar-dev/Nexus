import { DeviceIdentityResolver } from '../src/connectivity/DeviceIdentityResolver';

describe('DeviceIdentityResolver', () => {
  it('merges BLE and LAN candidates only when both share the same verifiedDeviceId', () => {
    const resolver = new DeviceIdentityResolver();

    resolver.upsertBle({
      peripheralId: 'AA:BB:CC:DD:EE:01',
      advertisedName: 'NEXUS-A1',
      rssi: -55,
      verifiedDeviceId: 'fw-nexus-a1',
      model: 'ESP32-WROOM-DA',
      firmwareVersion: null,
      serviceUuids: [],
      seenAt: 1000,
    });

    const merged = resolver.upsertLan({
      ip: '192.168.1.50',
      port: 80,
      hostname: 'nexus-a1.local',
      serviceName: 'NEXUS-A1',
      verifiedDeviceId: 'fw-nexus-a1',
      deviceName: 'NEXUS-A1',
      model: null,
      firmwareVersion: '1.0.4',
      seenAt: 2000,
    });

    expect(merged).toHaveLength(1);
    expect(merged[0].sources).toEqual({ ble: true, lan: true });
    expect(merged[0].model).toBe('ESP32-WROOM-DA');
    expect(merged[0].firmwareVersion).toBe('1.0.4');
    expect(merged[0].ble?.peripheralId).toBe('AA:BB:CC:DD:EE:01');
    expect(merged[0].lan?.ip).toBe('192.168.1.50');
  });

  it('keeps unverified BLE and LAN candidates separate', () => {
    const resolver = new DeviceIdentityResolver();

    resolver.upsertBle({
      peripheralId: 'AA:BB:CC:DD:EE:02',
      advertisedName: 'NEXUS-B2',
      rssi: -68,
      verifiedDeviceId: null,
      model: null,
      firmwareVersion: null,
      serviceUuids: [],
      seenAt: 1000,
    });

    const list = resolver.upsertLan({
      ip: '192.168.1.51',
      port: 80,
      hostname: 'nexus-b2.local',
      serviceName: 'NEXUS-B2',
      verifiedDeviceId: null,
      deviceName: 'NEXUS-B2',
      model: null,
      firmwareVersion: null,
      seenAt: 2000,
    });

    expect(list).toHaveLength(2);
    expect(list.some((d) => d.sources.ble && !d.sources.lan)).toBe(true);
    expect(list.some((d) => !d.sources.ble && d.sources.lan)).toBe(true);
  });
});
