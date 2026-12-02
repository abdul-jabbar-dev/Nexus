const mockOn = jest.fn();
const mockRemoveListener = jest.fn();
const mockScan = jest.fn();
const mockStop = jest.fn();

jest.mock('react-native-zeroconf', () => ({
  __esModule: true,
  default: jest.fn().mockImplementation(() => ({
    on: mockOn,
    removeListener: mockRemoveListener,
    scan: mockScan,
    stop: mockStop,
  })),
}));

import { MdnsDiscovery } from '../src/connectivity/MdnsDiscovery';

describe('NEXUS mDNS discovery', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    mockOn.mockReset();
    mockRemoveListener.mockReset();
    mockScan.mockReset();
    mockStop.mockReset();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('resolves only NEXUS services with the verified TXT contract', async () => {
    const discovery = new MdnsDiscovery();
    const onFound = jest.fn();
    const onError = jest.fn();
    const onComplete = jest.fn();
    await discovery.start({ onFound, onError, onComplete }, 5000);

    expect(mockScan).toHaveBeenCalledWith({
      type: 'nexus',
      protocol: 'tcp',
      domain: 'local.',
    });
    const resolved = mockOn.mock.calls.find(([event]) => event === 'resolved')?.[1] as
      | ((service: object) => void)
      | undefined;
    expect(resolved).toBeDefined();
    resolved?.({
      name: 'NEXUS-F1FA88',
      host: 'nexus-f1fa88.local.',
      port: 80,
      addresses: ['192.168.1.25'],
      ipv4: ['192.168.1.25'],
      txt: {
        id: 'nexus-f1fa88',
        name: 'NEXUS-F1FA88',
        model: 'ESP32-WROOM-DA',
        fw: '2.1.0',
        v: '1',
      },
    });
    resolved?.({
      name: 'Untrusted',
      host: 'untrusted.local.',
      port: 80,
      addresses: ['192.168.1.50'],
      ipv4: ['192.168.1.50'],
      txt: { id: 'nexus-f1fa88', name: 'NEXUS-F1FA88', v: '0' },
    });

    expect(onFound).toHaveBeenCalledTimes(1);
    expect(onFound).toHaveBeenCalledWith(
      expect.objectContaining({
        ip: '192.168.1.25',
        port: 80,
        hostname: 'nexus-f1fa88.local',
        verifiedDeviceId: 'nexus-f1fa88',
        firmwareVersion: '2.1.0',
      }),
    );
    expect(onError).not.toHaveBeenCalled();

    jest.advanceTimersByTime(5000);
    expect(mockStop).toHaveBeenCalledTimes(1);
    expect(onComplete).toHaveBeenCalledTimes(1);
    expect(discovery.isRunning()).toBe(false);
  });
});
