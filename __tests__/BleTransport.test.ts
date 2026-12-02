jest.mock('react-native-ble-plx', () => ({
  BleManager: jest.fn(),
  State: { PoweredOn: 'PoweredOn', PoweredOff: 'PoweredOff' },
}));

import { Buffer } from 'buffer';
import { BleTransport, normalizeBleDevice } from '../src/connectivity/BleTransport';
import { FIRMWARE_CONTRACT } from '../src/protocol/firmwareContract';

describe('BleTransport GATT sequencing and notifications', () => {
  it('reads the firmware device ID from company 0xFFFF manufacturer data', () => {
    const manufacturerData = Buffer.concat([
      Buffer.from([0xff, 0xff]),
      Buffer.from('nexus-f1fa88', 'ascii'),
    ]).toString('base64');

    expect(
      normalizeBleDevice({
        id: 'peripheral',
        manufacturerData,
      } as never).verifiedDeviceId,
    ).toBe('nexus-f1fa88');
  });

  it('subscribes to response then event notifications before becoming ready', async () => {
    const calls: string[] = [];
    const monitors = new Map<string, (error: null, characteristic: { value: string }) => void>();
    const device = {
      id: 'peripheral-1',
      requestMTU: jest.fn(async () => {
        calls.push('mtu');
        return device;
      }),
      discoverAllServicesAndCharacteristics: jest.fn(async () => {
        calls.push('discover');
        return device;
      }),
      monitorCharacteristicForService: jest.fn(
        (_service: string, characteristic: string, listener: (error: null, value: { value: string }) => void) => {
          calls.push(characteristic);
          monitors.set(characteristic, listener);
          return { remove: jest.fn() };
        },
      ),
      writeCharacteristicWithResponseForService: jest.fn(async () => device),
      readCharacteristicForService: jest.fn(async () => ({ value: null })),
    };
    const manager = {
      state: jest.fn().mockResolvedValue('PoweredOn'),
      connectToDevice: jest.fn().mockResolvedValue(device),
      onDeviceDisconnected: jest.fn(() => ({ remove: jest.fn() })),
      cancelDeviceConnection: jest.fn().mockResolvedValue(device),
    };
    const transport = new BleTransport(manager as never);
    const listener = jest.fn();
    transport.onEvent(listener);

    await transport.connect('peripheral-1');

    const { characteristics } = FIRMWARE_CONTRACT.ble;
    expect(calls).toEqual([
      'mtu',
      'discover',
      characteristics.response,
      characteristics.event,
    ]);
    expect(manager.connectToDevice).toHaveBeenCalledWith('peripheral-1');
    expect(transport.isConnected).toBe(true);

    const event = {
      v: 1,
      id: 'event-1',
      event: 'touch',
      p: { sensor: 'A', gesture: 'tap' },
    };
    monitors.get(characteristics.event)?.(null, {
      value: Buffer.from(JSON.stringify(event), 'utf-8').toString('base64'),
    });
    expect(listener).toHaveBeenCalledWith(event);

    await transport.disconnect();
  });

  it('notifies listeners and clears state on an unexpected native disconnect', async () => {
    let disconnected: ((error?: { message?: string }) => void) | undefined;
    const device = {
      id: 'peripheral-2',
      requestMTU: jest.fn(async () => device),
      discoverAllServicesAndCharacteristics: jest.fn(async () => device),
      monitorCharacteristicForService: jest.fn(() => ({ remove: jest.fn() })),
      writeCharacteristicWithResponseForService: jest.fn(async () => device),
      readCharacteristicForService: jest.fn(async () => ({ value: null })),
    };
    const manager = {
      state: jest.fn().mockResolvedValue('PoweredOn'),
      connectToDevice: jest.fn().mockResolvedValue(device),
      onDeviceDisconnected: jest.fn((_id, callback) => {
        disconnected = callback;
        return { remove: jest.fn() };
      }),
      cancelDeviceConnection: jest.fn().mockResolvedValue(device),
    };
    const transport = new BleTransport(manager as never);
    const onDisconnected = jest.fn();
    transport.onDisconnected(onDisconnected);

    await transport.connect('peripheral-2');
    disconnected?.({ message: 'link lost' });

    expect(transport.isConnected).toBe(false);
    expect(onDisconnected).toHaveBeenCalledWith('link lost');
    expect(manager.cancelDeviceConnection).toHaveBeenCalledWith('peripheral-2');
  });

  it('ignores a stale disconnect callback after connecting a newer peripheral', async () => {
    const disconnectCallbacks = new Map<string, (error?: { message?: string }) => void>();
    const makeDevice = (id: string) => ({
      id,
      requestMTU: jest.fn(async () => undefined),
      discoverAllServicesAndCharacteristics: jest.fn(async () => undefined),
      monitorCharacteristicForService: jest.fn(() => ({ remove: jest.fn() })),
      writeCharacteristicWithResponseForService: jest.fn(async () => undefined),
      readCharacteristicForService: jest.fn(async () => ({ value: null })),
    });
    const devices = new Map([
      ['peripheral-old', makeDevice('peripheral-old')],
      ['peripheral-new', makeDevice('peripheral-new')],
    ]);
    const manager = {
      state: jest.fn().mockResolvedValue('PoweredOn'),
      connectToDevice: jest.fn(async (id: string) => devices.get(id)!),
      onDeviceDisconnected: jest.fn((id: string, callback: (error?: { message?: string }) => void) => {
        disconnectCallbacks.set(id, callback);
        return { remove: jest.fn() };
      }),
      cancelDeviceConnection: jest.fn().mockResolvedValue(undefined),
    };
    const transport = new BleTransport(manager as never);
    await transport.connect('peripheral-old');
    const staleDisconnect = disconnectCallbacks.get('peripheral-old');

    await transport.connect('peripheral-new');
    staleDisconnect?.({ message: 'late disconnect from previous connection' });

    expect(transport.isConnected).toBe(true);
    expect(transport.state).toBe('ready');
    await transport.disconnect();
  });

  it('serializes a pending connect, disconnect, and replacement connect', async () => {
    let resolveOldConnection: ((device: ReturnType<typeof makeDevice>) => void) | null = null;
    function makeDevice(id: string) {
      return {
        id,
        requestMTU: jest.fn(async () => undefined),
        discoverAllServicesAndCharacteristics: jest.fn(async () => undefined),
        monitorCharacteristicForService: jest.fn(() => ({ remove: jest.fn() })),
        writeCharacteristicWithResponseForService: jest.fn(async () => undefined),
        readCharacteristicForService: jest.fn(async () => ({ value: null })),
      };
    }
    const oldDevice = makeDevice('peripheral-pending');
    const newDevice = makeDevice('peripheral-replacement');
    const manager = {
      state: jest.fn().mockResolvedValue('PoweredOn'),
      connectToDevice: jest.fn((id: string) =>
        id === oldDevice.id
          ? new Promise<ReturnType<typeof makeDevice>>((resolve) => {
              resolveOldConnection = resolve;
            })
          : Promise.resolve(newDevice),
      ),
      onDeviceDisconnected: jest.fn(() => ({ remove: jest.fn() })),
      cancelDeviceConnection: jest.fn().mockResolvedValue(undefined),
    };
    const transport = new BleTransport(manager as never);

    const oldConnect = transport.connect(oldDevice.id);
    await Promise.resolve();
    await Promise.resolve();
    const disconnect = transport.disconnect();
    const replacementConnect = transport.connect(newDevice.id);
    resolveOldConnection?.(oldDevice);

    await expect(oldConnect).rejects.toThrow('interrupted');
    await disconnect;
    await replacementConnect;
    expect(transport.isConnected).toBe(true);
    expect(manager.connectToDevice).toHaveBeenLastCalledWith(newDevice.id);
    await transport.disconnect();
  });

  it('retries a transient GATT write failure once before surfacing success', async () => {
    const device = {
      id: 'peripheral-write-retry',
      requestMTU: jest.fn(async () => undefined),
      discoverAllServicesAndCharacteristics: jest.fn(async () => undefined),
      monitorCharacteristicForService: jest.fn(() => ({ remove: jest.fn() })),
      writeCharacteristicWithResponseForService: jest
        .fn()
        .mockRejectedValueOnce(new Error('temporary GATT busy'))
        .mockResolvedValueOnce(undefined),
      readCharacteristicForService: jest.fn(async () => ({ value: null })),
    };
    const manager = {
      state: jest.fn().mockResolvedValue('PoweredOn'),
      connectToDevice: jest.fn().mockResolvedValue(device),
      onDeviceDisconnected: jest.fn(() => ({ remove: jest.fn() })),
      cancelDeviceConnection: jest.fn().mockResolvedValue(undefined),
    };
    const transport = new BleTransport(manager as never);
    await transport.connect('peripheral-write-retry');

    await expect(
      transport.send({ v: 1, id: 'write-1', cmd: 'device.info', p: {} }),
    ).resolves.toBeUndefined();
    expect(device.writeCharacteristicWithResponseForService).toHaveBeenCalledTimes(2);
    await transport.disconnect();
  });

  it('falls back to the device.info command after a failed AAA1 read and one retry', async () => {
    let responseCallback:
      | ((error: null, characteristic: { value: string }) => void)
      | undefined;
    const info = {
      deviceId: 'nexus-f1fa88',
      deviceName: 'NEXUS-F1FA88',
      model: 'NEXUS-V2',
    };
    const device = {
      id: 'peripheral-3',
      requestMTU: jest.fn(async () => device),
      discoverAllServicesAndCharacteristics: jest.fn(async () => device),
      monitorCharacteristicForService: jest.fn(
        (_service: string, characteristic: string, callback: typeof responseCallback) => {
          if (characteristic === FIRMWARE_CONTRACT.ble.characteristics.response) {
            responseCallback = callback;
          }
          return { remove: jest.fn() };
        },
      ),
      writeCharacteristicWithResponseForService: jest.fn(
        async (_service: string, _characteristic: string, payload: string) => {
          const command = JSON.parse(Buffer.from(payload, 'base64').toString('utf-8'));
          expect(command).toEqual({ v: 1, id: 'init-info', cmd: 'device.info', p: {} });
          responseCallback?.(null, {
            value: Buffer.from(
              JSON.stringify({ v: 1, id: 'init-info', ok: true, p: info }),
              'utf-8',
            ).toString('base64'),
          });
          return device;
        },
      ),
      readCharacteristicForService: jest.fn().mockRejectedValue(new Error('read unavailable')),
    };
    const manager = {
      state: jest.fn().mockResolvedValue('PoweredOn'),
      connectToDevice: jest.fn().mockResolvedValue(device),
      onDeviceDisconnected: jest.fn(() => ({ remove: jest.fn() })),
      cancelDeviceConnection: jest.fn().mockResolvedValue(device),
    };
    const transport = new BleTransport(manager as never);
    await transport.connect('peripheral-3');

    await expect(transport.readDeviceInfo()).resolves.toEqual(info);
    expect(device.readCharacteristicForService).toHaveBeenCalledTimes(2);
    expect(device.writeCharacteristicWithResponseForService).toHaveBeenCalledTimes(1);

    await transport.disconnect();
  });
});
