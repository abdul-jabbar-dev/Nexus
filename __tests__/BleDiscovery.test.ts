const mockStartDeviceScan = jest.fn();
const mockStopDeviceScan = jest.fn();
const mockState = jest.fn().mockResolvedValue('PoweredOn');

jest.mock('react-native-ble-plx', () => ({
  BleManager: jest.fn().mockImplementation(() => ({
    state: mockState,
    onStateChange: jest.fn(() => ({ remove: jest.fn() })),
    startDeviceScan: mockStartDeviceScan,
    stopDeviceScan: mockStopDeviceScan,
  })),
  State: { PoweredOn: 'PoweredOn', PoweredOff: 'PoweredOff' },
}));

import { BleScanner } from '../src/connectivity/BleTransport';
import { DiscoveryManager } from '../src/connectivity/DiscoveryManager';
import {
  FIRMWARE_CONTRACT,
  isBleContractVerified,
  isHmacContractVerified,
  isLanContractVerified,
} from '../src/protocol/firmwareContract';

describe('Verified BLE Discovery', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    mockStartDeviceScan.mockReset();
    mockStopDeviceScan.mockReset();
    mockState.mockResolvedValue('PoweredOn');
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('has the frozen BLE, LAN, and HMAC contracts enabled', () => {
    expect(isBleContractVerified()).toBe(true);
    expect(isLanContractVerified()).toBe(true);
    expect(isHmacContractVerified()).toBe(true);
  });

  it('BleScanner starts scanning with verified service UUID instead of throwing CONTRACT_BLOCKED', async () => {
    const scanner = new BleScanner();
    const onFound = jest.fn();

    await scanner.startScan({ timeoutMs: 5000, onFound });

    expect(mockStartDeviceScan).toHaveBeenCalledTimes(1);
    expect(mockStartDeviceScan).toHaveBeenCalledWith(
      [FIRMWARE_CONTRACT.ble.serviceUuid],
      { allowDuplicates: true },
      expect.any(Function),
    );
    expect(scanner.isScanning()).toBe(true);

    // Simulate ESP32-WROOM-DA advertising as NEXUS-A1B2C3
    const scanCallback = mockStartDeviceScan.mock.calls[0][2];
    scanCallback(null, {
      id: 'AA:BB:CC:DD:EE:FF',
      name: 'NEXUS-A1B2C3',
      localName: 'NEXUS-A1B2C3',
      rssi: -58,
      serviceUUIDs: [FIRMWARE_CONTRACT.ble.serviceUuid],
    });

    expect(onFound).toHaveBeenCalledWith(
      expect.objectContaining({
        peripheralId: 'AA:BB:CC:DD:EE:FF',
        advertisedName: 'NEXUS-A1B2C3',
        rssi: -58,
      }),
    );

    scanner.stopScan();
    expect(scanner.isScanning()).toBe(false);
  });

  it('does not start an obsolete scan after stop cancels pending adapter-state lookup', async () => {
    let resolveState: ((state: string) => void) | undefined;
    mockState.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveState = resolve;
        }),
    );
    const scanner = new BleScanner();
    const start = scanner.startScan({ timeoutMs: 5000, onFound: jest.fn() });

    scanner.stopScan();
    resolveState?.('PoweredOn');
    await start;

    expect(mockStartDeviceScan).not.toHaveBeenCalled();
    expect(scanner.isScanning()).toBe(false);
  });

  it('DiscoveryManager.refresh() surfaces NEXUS-XXXXXX devices while mDNS reports blocked', async () => {
    const discovery = new DiscoveryManager();
    await discovery.refresh(5000);

    const initial = discovery.getSnapshot();
    expect(initial.status).toBe('scanning');
    expect(initial.bleStatus).toBe('scanning');
    expect(initial.lanStatus).toBe('blocked');

    const scanCallback = mockStartDeviceScan.mock.calls[0][2];
    scanCallback(null, {
      id: '11:22:33:44:55:66',
      name: 'NEXUS-9F8E7D',
      localName: 'NEXUS-9F8E7D',
      rssi: -62,
      serviceUUIDs: [FIRMWARE_CONTRACT.ble.serviceUuid],
    });

    const updated = discovery.getSnapshot();
    expect(updated.devices).toHaveLength(1);
    expect(updated.devices[0].displayName).toBe('NEXUS-9F8E7D');
    expect(updated.devices[0].sources).toEqual({ ble: true, lan: false });

    jest.advanceTimersByTime(5000);
    const completed = discovery.getSnapshot();
    expect(completed.bleStatus).toBe('completed');
    expect(completed.status).toBe('completed');
  });
});
