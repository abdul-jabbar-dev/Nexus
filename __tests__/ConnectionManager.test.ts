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
});
