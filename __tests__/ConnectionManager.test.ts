jest.mock('react-native-ble-plx', () => ({
  BleManager: jest.fn().mockImplementation(() => ({
    state: jest.fn().mockResolvedValue('PoweredOn'),
    onStateChange: jest.fn(() => ({ remove: jest.fn() })),
    startDeviceScan: jest.fn(),
    stopDeviceScan: jest.fn(),
  })),
  State: { PoweredOn: 'PoweredOn', PoweredOff: 'PoweredOff' },
}));

import {
  computeBackoffMs,
  ConnectionManager,
  ConnectionManagerPool,
} from '../src/connectivity/ConnectionManager';
import { BleTransport } from '../src/connectivity/BleTransport';
import { LanTransport, LanTransportError } from '../src/connectivity/LanTransport';
import { CommandEnvelope, MAX_RETRIES, ResponseEnvelope } from '../src/protocol/envelope';

describe('ConnectionManager & backoff policy', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('computes bounded exponential backoff with jitter', () => {
    const policy = { maxAttempts: 5, baseDelayMs: 1000, maxDelayMs: 10000, jitterRatio: 0.2 };
    expect(computeBackoffMs(1, policy, () => 0.5)).toBe(1000);
    expect(computeBackoffMs(2, policy, () => 0.5)).toBe(2000);
    expect(computeBackoffMs(5, policy, () => 0.5)).toBe(10000);
    expect(computeBackoffMs(1, policy, () => 0)).toBe(800);
    expect(computeBackoffMs(1, policy, () => 1)).toBe(1200);
  });

  it('tracks explicit disconnect and cancels pending reconnects', async () => {
    const mgr = new ConnectionManager('dev-1', {
      maxAttempts: 3,
      baseDelayMs: 1000,
      maxDelayMs: 5000,
      jitterRatio: 0,
    });

    mgr.scheduleReconnect('link lost');
    expect(mgr.getSnapshot().connection.status).toBe('reconnecting');

    await mgr.disconnect();
    expect(mgr.getSnapshot().explicitlyDisconnected).toBe(true);
    expect(mgr.getSnapshot().connection.status).toBe('disconnected');

    // Scheduling reconnect after explicit disconnect is a no-op.
    mgr.scheduleReconnect('ignored');
    expect(mgr.getSnapshot().connection.status).toBe('disconnected');

    await mgr.dispose();
  });

  it('continues retry scheduling after the configured backoff tiers', async () => {
    const mgr = new ConnectionManager('dev-retry', {
      maxAttempts: 2,
      baseDelayMs: 100,
      maxDelayMs: 500,
      jitterRatio: 0,
    });

    for (let retry = 0; retry < 5; retry += 1) {
      mgr.scheduleReconnect('link lost');
      expect(mgr.getSnapshot().connection.status).toBe('reconnecting');
    }

    await mgr.disconnect();
    expect(mgr.getSnapshot().connection.status).toBe('disconnected');
    await mgr.dispose();
  });

  it('isolates ConnectionManager instances per deviceId in ConnectionManagerPool', async () => {
    const pool = new ConnectionManagerPool();
    const m1 = pool.getOrCreate('dev-a');
    const m2 = pool.getOrCreate('dev-b');

    expect(m1).not.toBe(m2);
    await m1.disconnect();
    expect(m1.getSnapshot().connection.status).toBe('disconnected');
    expect(m2.getSnapshot().connection.status).toBe('saved');

    await pool.remove('dev-a');
    await pool.remove('dev-b');
  });

  it('keeps both links online and falls back to BLE when LAN commands fail', async () => {
    let bleConnected = false;
    const bleSendTimes: number[] = [];
    let responseListener: ((response: ResponseEnvelope) => void) | null = null;
    let disconnectListener: (reason?: string) => void = () => undefined;
    const bleReconnected = jest.fn();
    const ble = {
      get isConnected() {
        return bleConnected;
      },
      connect: jest.fn(async () => {
        bleConnected = true;
      }),
      disconnect: jest.fn(async () => {
        bleConnected = false;
      }),
      onResponse: (listener: (response: ResponseEnvelope) => void) => {
        responseListener = listener;
        return () => undefined;
      },
      onEvent: () => () => undefined,
      onDisconnected: (listener: (reason?: string) => void) => {
        disconnectListener = listener;
        return () => undefined;
      },
      send: jest.fn(async (command: CommandEnvelope) => {
        bleSendTimes.push(Date.now());
        responseListener?.({ v: 1, id: command.id, ok: true, p: {} });
      }),
    } as unknown as BleTransport;
    let lanConfigured = false;
    const lan = {
      get isConfigured() {
        return lanConfigured;
      },
      get baseUrl() {
        return lanConfigured ? 'http://nexus.local' : null;
      },
      configure: jest.fn(() => {
        lanConfigured = true;
      }),
      verifyReachability: jest.fn().mockResolvedValue(true),
      connectEvents: jest.fn(),
      disconnectEvents: jest.fn(),
      clearConfiguration: jest.fn(() => {
        lanConfigured = false;
      }),
      onEvent: () => () => undefined,
      onClose: () => () => undefined,
      send: jest.fn().mockRejectedValue(
        new LanTransportError('LAN_UNREACHABLE', 'LAN link lost'),
      ),
    } as unknown as LanTransport;
    const mgr = new ConnectionManager('hybrid-device', undefined, ble, lan);
    mgr.onBleReconnected(bleReconnected);

    await Promise.all([
      mgr.connectBle('ble-peripheral'),
      mgr.adoptLan({
        baseUrl: 'http://nexus.local',
        deviceToken: 'token',
        signingKey: 'key',
      }),
    ]);

    expect(mgr.getSnapshot().connection).toEqual({
      status: 'online',
      activeTransport: 'hybrid',
    });

    const bleConnectCalls = ble.connect.mock.calls.length;
    const lanVerifyCalls = lan.verifyReachability.mock.calls.length;
    await mgr.reconcileOnForeground();
    expect(ble.connect).toHaveBeenCalledTimes(bleConnectCalls);
    expect(lan.verifyReachability).toHaveBeenCalledTimes(lanVerifyCalls);

    const response = await mgr.sendCommand('expression.set', { expression: 'HAPPY' });
    expect(response.ok).toBe(true);
    expect(lan.send).toHaveBeenCalledTimes(MAX_RETRIES + 1);
    expect(ble.send).toHaveBeenCalledTimes(1);

    const wifiCommand = mgr.sendCommand('wifi.set', { ssid: 'home' });
    await jest.advanceTimersByTimeAsync(50);
    await wifiCommand;
    expect(lan.send).toHaveBeenCalledTimes(MAX_RETRIES + 1);
    expect(ble.send).toHaveBeenCalledTimes(2);
    expect(bleSendTimes[1] - bleSendTimes[0]).toBeGreaterThanOrEqual(50);

    bleConnected = false;
    disconnectListener('Bluetooth turned off');
    expect(mgr.getSnapshot().connection).toEqual({
      status: 'online',
      activeTransport: 'lan',
    });
    await jest.advanceTimersByTimeAsync(2000);
    expect(mgr.getSnapshot().connection).toEqual({
      status: 'online',
      activeTransport: 'hybrid',
    });
    expect(bleReconnected).toHaveBeenCalledTimes(1);
    await mgr.dispose();
  });
});
