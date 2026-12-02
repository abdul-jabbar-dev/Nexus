/**
 * BLE transport for NEXUS. Wraps react-native-ble-plx behind a clean
 * per-device transport interface while sharing a single native BleManager.
 *
 * Contract note: BLE GATT UUIDs and pairing/auth procedures are isolated in
 * src/protocol/firmwareContract.ts and marked unverified until confirmed
 * against the ESP32-WROOM-DA firmware.
 */
import { BleManager, Device, State, Subscription } from 'react-native-ble-plx';
import { Buffer } from 'buffer';
import {
  CommandEnvelope,
  EventEnvelope,
  REQUEST_TIMEOUT_MS,
  ResponseEnvelope,
} from '../protocol/envelope';
import {
  FIRMWARE_CONTRACT,
  isBleContractVerified,
} from '../protocol/firmwareContract';
import { isValidEventEnvelope, isValidResponseEnvelope } from '../protocol/validators';
import { BleDiscoveryCandidate } from '../types/device';

export type BleConnectionState =
  | 'disconnected'
  | 'scanning'
  | 'connecting'
  | 'authenticating'
  | 'ready';

type ResponseListener = (res: ResponseEnvelope) => void;
type EventListener = (evt: EventEnvelope) => void;
type DisconnectListener = (reason?: string) => void;

let sharedBleManager: BleManager | null = null;

export function getSharedBleManager(): BleManager {
  if (!sharedBleManager) {
    sharedBleManager = new BleManager();
  }
  return sharedBleManager;
}

export class BleTransportError extends Error {
  constructor(
    public readonly code:
      | 'CONTRACT_BLOCKED'
      | 'BLUETOOTH_DISABLED'
      | 'BLE_SCAN_TIMEOUT'
      | 'BLE_CONNECTION_FAILED'
      | 'AUTH_FAILED'
      | 'INVALID_RESPONSE',
    message: string,
  ) {
    super(message);
    this.name = 'BleTransportError';
  }
}

export interface BleScanOptions {
  timeoutMs?: number;
  onFound: (candidate: BleDiscoveryCandidate) => void;
  onError?: (err: BleTransportError) => void;
  onTimeout?: () => void;
}

export class BleScanner {
  private scanTimer: ReturnType<typeof setTimeout> | null = null;
  private scanning = false;
  private scanGeneration = 0;
  private seenInWindow = new Map<string, number>();

  constructor(private readonly manager: BleManager = getSharedBleManager()) {}

  async getAdapterState(): Promise<State> {
    return this.manager.state();
  }

  onAdapterStateChange(listener: (state: State) => void): Subscription {
    return this.manager.onStateChange(listener, true);
  }

  async startScan(options: BleScanOptions): Promise<void> {
    const { timeoutMs = 10_000, onFound, onError, onTimeout } = options;
    this.stopScan();
    const generation = this.scanGeneration;

    if (!isBleContractVerified()) {
      throw new BleTransportError(
        'CONTRACT_BLOCKED',
        'BLE scan blocked: firmware GATT service UUIDs and advertisement contract are not yet verified.',
      );
    }

    const adapterState = await this.manager.state();
    if (generation !== this.scanGeneration) return;
    if (adapterState !== State.PoweredOn) {
      throw new BleTransportError(
        'BLUETOOTH_DISABLED',
        `Bluetooth is not ready (current state: ${adapterState}). Please enable Bluetooth and try again.`,
      );
    }

    this.seenInWindow.clear();
    this.scanning = true;

    const serviceUuid = FIRMWARE_CONTRACT.ble.serviceUuid;
    const prefix = FIRMWARE_CONTRACT.ble.advertisedNamePrefix;

    this.manager.startDeviceScan([serviceUuid], { allowDuplicates: true }, (error, device) => {
      if (generation !== this.scanGeneration || !this.scanning) return;
      if (error) {
        this.stopScan();
        onError?.(new BleTransportError('BLE_CONNECTION_FAILED', error.message || 'BLE scan failed'));
        return;
      }
      if (!device) return;

      const matchesPrefix = device.name?.startsWith(prefix) || device.localName?.startsWith(prefix);
      const hasService = device.serviceUUIDs?.some(
        (uuid) => uuid.toUpperCase() === serviceUuid.toUpperCase(),
      );
      if (!matchesPrefix && !hasService) return;

      const now = Date.now();
      const lastSeen = this.seenInWindow.get(device.id) ?? 0;
      if (now - lastSeen < 750) return;
      this.seenInWindow.set(device.id, now);

      onFound(normalizeBleDevice(device, now));
    });

    this.scanTimer = setTimeout(() => {
      if (this.scanning && generation === this.scanGeneration) {
        this.stopScan();
        onTimeout?.();
      }
    }, timeoutMs);
  }

  stopScan(): void {
    this.scanGeneration += 1;
    if (this.scanTimer) {
      clearTimeout(this.scanTimer);
      this.scanTimer = null;
    }
    this.scanning = false;
    try {
      this.manager.stopDeviceScan();
    } catch {
      // Ignore if no native scan was active.
    }
  }

  isScanning(): boolean {
    return this.scanning;
  }
}

export function normalizeBleDevice(device: Device, seenAt = Date.now()): BleDiscoveryCandidate {
  const verifiedDeviceId = parseManufacturerDeviceId(device.manufacturerData);
  return {
    peripheralId: device.id,
    advertisedName: device.name ?? device.localName ?? null,
    rssi: typeof device.rssi === 'number' ? device.rssi : null,
    verifiedDeviceId,
    model: null,
    firmwareVersion: null,
    serviceUuids: device.serviceUUIDs ?? [],
    seenAt,
  };
}

export class BleTransport {
  private device: Device | null = null;
  private responseSub: Subscription | null = null;
  private eventSub: Subscription | null = null;
  private disconnectSub: Subscription | null = null;
  private responseListeners = new Set<ResponseListener>();
  private eventListeners = new Set<EventListener>();
  private disconnectListeners = new Set<DisconnectListener>();
  private _state: BleConnectionState = 'disconnected';
  private connectingPeripheralId: string | null = null;
  private connectPromise: Promise<void> | null = null;
  private connectionGeneration = 0;
  private gattQueue: Promise<void> = Promise.resolve();
  private lifecycleQueue: Promise<void> = Promise.resolve();

  constructor(private readonly manager: BleManager = getSharedBleManager()) {}

  get state(): BleConnectionState {
    return this._state;
  }

  get isConnected(): boolean {
    return this._state === 'ready' && this.device !== null;
  }

  async readRssi(): Promise<number | null> {
    const device = this.device;
    if (!device || this._state !== 'ready') return null;
    const result = await this.enqueueGattOp(() => device.readRSSI());
    return typeof result.rssi === 'number' ? result.rssi : null;
  }

  connect(peripheralId: string): Promise<void> {
    if (!isBleContractVerified()) {
      return Promise.reject(new BleTransportError(
        'CONTRACT_BLOCKED',
        'BLE connection blocked: firmware GATT UUIDs and pairing/auth contract are not yet verified.',
      ));
    }

    if (this._state === 'ready' && this.device?.id === peripheralId) return Promise.resolve();
    if (this.connectPromise && this.connectingPeripheralId === peripheralId) {
      return this.connectPromise;
    }

    const generation = ++this.connectionGeneration;
    this.connectingPeripheralId = peripheralId;
    this._state = 'connecting';
    const operation = this.enqueueLifecycleOp(() => this.connectInternal(peripheralId, generation));
    let queuedConnect: Promise<void>;
    queuedConnect = operation.finally(() => {
      if (this.connectPromise === queuedConnect) {
        this.connectPromise = null;
        if (generation === this.connectionGeneration) this.connectingPeripheralId = null;
      }
    });
    this.connectPromise = queuedConnect;
    return queuedConnect;
  }

  private async connectInternal(peripheralId: string, generation: number): Promise<void> {
    let device: Device | null = null;
    try {
      this.assertGenerationCurrent(generation);
      if (this.device && this.device.id !== peripheralId) {
        const previousDevice = this.device;
        this.cleanupSubscriptions();
        this.device = null;
        await this.manager.cancelDeviceConnection(previousDevice.id).catch(() => undefined);
        this.assertGenerationCurrent(generation);
      }
      const adapterState = await this.manager.state();
      if (adapterState !== State.PoweredOn) {
        throw new BleTransportError(
          'BLUETOOTH_DISABLED',
          `Bluetooth is disabled (${adapterState}).`,
        );
      }
      const connectedDevice = await this.withTransientRetry(
        () => this.manager.connectToDevice(peripheralId),
        generation,
      );
      device = connectedDevice;
      this.assertGenerationCurrent(generation);
      this.device = connectedDevice;
      try {
        await this.enqueueGattOp(() => connectedDevice.requestMTU(247));
      } catch {
        // Continue with the negotiated default ATT MTU if optional MTU exchange fails.
      }
      await this.enqueueGattOp(() => connectedDevice.discoverAllServicesAndCharacteristics());
      this.assertConnectionCurrent(connectedDevice, generation);

      this.disconnectSub?.remove();
      this.disconnectSub = this.manager.onDeviceDisconnected(connectedDevice.id, (err) => {
        this.handleUnexpectedDisconnect(generation, err?.message);
      });

      this._state = 'authenticating';
      const { serviceUuid, characteristics } = FIRMWARE_CONTRACT.ble;

      await this.enqueueGattOp(() => {
        this.assertConnectionCurrent(connectedDevice, generation);
        this.responseSub = connectedDevice.monitorCharacteristicForService(
          serviceUuid,
          characteristics.response,
          (error, characteristic) => {
            if (error) {
              this.handleUnexpectedDisconnect(generation, error.message);
              return;
            }
            if (!characteristic?.value || generation !== this.connectionGeneration) return;
            try {
              const parsed = this.decode<unknown>(characteristic.value);
              if (isValidResponseEnvelope(parsed)) {
                this.responseListeners.forEach((l) => l(parsed));
              }
            } catch {
              // Malformed frame ignored; request timeout handles unfulfilled commands.
            }
          },
        );
      });

      await this.enqueueGattOp(() => {
        this.assertConnectionCurrent(connectedDevice, generation);
        this.eventSub = connectedDevice.monitorCharacteristicForService(
          serviceUuid,
          characteristics.event,
          (error, characteristic) => {
            if (error) {
              this.handleUnexpectedDisconnect(generation, error.message);
              return;
            }
            if (!characteristic?.value || generation !== this.connectionGeneration) return;
            try {
              const parsed = this.decode<unknown>(characteristic.value);
              if (isValidEventEnvelope(parsed)) {
                this.eventListeners.forEach((l) => l(parsed));
              }
            } catch {
              // Ignore malformed event frame.
            }
          },
        );
      });

      await delay(150);
      this.assertConnectionCurrent(connectedDevice, generation);

      this._state = 'ready';
    } catch (err) {
      if (device) {
        if (this.device === device) {
          this.cleanupSubscriptions();
          this.device = null;
        }
        await this.manager.cancelDeviceConnection(device.id).catch(() => undefined);
      } else {
        await this.manager.cancelDeviceConnection(peripheralId).catch(() => undefined);
      }
      if (generation === this.connectionGeneration) {
        this._state = 'disconnected';
        this.connectingPeripheralId = null;
      }
      if (err instanceof BleTransportError) throw err;
      const message = err instanceof Error && /operation (?:was )?cancelled/i.test(err.message)
        ? 'Bluetooth connection was interrupted. Please try again.'
        : err instanceof BleTransportError
          ? err.message
          : 'Could not connect to NEXUS over Bluetooth. Keep the device nearby and try again.';
      throw new BleTransportError(
        'BLE_CONNECTION_FAILED',
        message,
      );
    }
  }

  disconnect(): Promise<void> {
    const peripheralId = this.device?.id ?? this.connectingPeripheralId;
    const generation = ++this.connectionGeneration;
    this.connectingPeripheralId = null;
    this._state = 'disconnected';
    return this.enqueueLifecycleOp(async () => {
      if (this.device?.id === peripheralId) {
        this.cleanupSubscriptions();
        this.device = null;
      }
      if (peripheralId) {
        await this.manager.cancelDeviceConnection(peripheralId).catch(() => undefined);
      }
      if (generation === this.connectionGeneration && !this.device) {
        this.cleanupSubscriptions();
        this._state = 'disconnected';
      }
    });
  }

  async send(cmd: CommandEnvelope): Promise<void> {
    if (!isBleContractVerified()) {
      throw new BleTransportError(
        'CONTRACT_BLOCKED',
        'BLE command blocked: firmware GATT contract is not verified.',
      );
    }
    if (!this.device || this._state !== 'ready') {
      throw new BleTransportError('BLE_CONNECTION_FAILED', 'BLE: not connected');
    }

    const { serviceUuid, characteristics } = FIRMWARE_CONTRACT.ble;
    const payload = this.encode(cmd);
    const device = this.device;
    await this.enqueueGattOp(() => {
      if (this.device !== device || this._state !== 'ready') {
        throw new BleTransportError('BLE_CONNECTION_FAILED', 'BLE: not connected');
      }
      return this.withTransientRetry(
        () => device.writeCharacteristicWithResponseForService(
          serviceUuid,
          characteristics.command,
          payload,
        ),
        this.connectionGeneration,
      );
    });
  }

  async readDeviceInfo(): Promise<unknown> {
    if (!isBleContractVerified()) {
      throw new BleTransportError(
        'CONTRACT_BLOCKED',
        'BLE deviceInfo read blocked: firmware GATT contract is not verified.',
      );
    }
    if (!this.device || this._state !== 'ready') {
      throw new BleTransportError('BLE_CONNECTION_FAILED', 'BLE: not connected');
    }

    const device = this.device;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const characteristic = await this.enqueueGattOp(() => {
          if (this.device !== device || this._state !== 'ready') {
            throw new BleTransportError('BLE_CONNECTION_FAILED', 'BLE: not connected');
          }
          return device.readCharacteristicForService(
            FIRMWARE_CONTRACT.ble.serviceUuid,
            FIRMWARE_CONTRACT.ble.characteristics.deviceInfo,
          );
        });
        if (!characteristic?.value) {
          throw new BleTransportError('INVALID_RESPONSE', 'BLE: empty deviceInfo characteristic');
        }
        return this.decode<unknown>(characteristic.value);
      } catch (error) {
        if (error instanceof BleTransportError && error.code === 'BLE_CONNECTION_FAILED') {
          throw error;
        }
        if (attempt === 0) await delay(300);
      }
    }

    return this.requestDeviceInfoOverCommand(device);
  }

  onResponse(listener: ResponseListener): () => void {
    this.responseListeners.add(listener);
    return () => this.responseListeners.delete(listener);
  }

  onEvent(listener: EventListener): () => void {
    this.eventListeners.add(listener);
    return () => this.eventListeners.delete(listener);
  }

  onDisconnected(listener: DisconnectListener): () => void {
    this.disconnectListeners.add(listener);
    return () => this.disconnectListeners.delete(listener);
  }

  private cleanupSubscriptions(): void {
    this.responseSub?.remove();
    this.responseSub = null;
    this.eventSub?.remove();
    this.eventSub = null;
    this.disconnectSub?.remove();
    this.disconnectSub = null;
  }

  private enqueueGattOp<T>(operation: () => Promise<T> | T): Promise<T> {
    const queued = this.gattQueue.then(operation);
    this.gattQueue = queued.then(
      () => undefined,
      () => undefined,
    );
    return queued;
  }

  private enqueueLifecycleOp<T>(operation: () => Promise<T>): Promise<T> {
    const queued = this.lifecycleQueue.then(operation);
    this.lifecycleQueue = queued.then(
      () => undefined,
      () => undefined,
    );
    return queued;
  }

  private async withTransientRetry<T>(
    operation: () => Promise<T>,
    generation: number,
  ): Promise<T> {
    let lastError: unknown;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      this.assertGenerationCurrent(generation);
      try {
        return await operation();
      } catch (error) {
        lastError = error;
        if (
          attempt > 0 ||
          (error instanceof BleTransportError &&
            (error.code === 'CONTRACT_BLOCKED' || error.code === 'BLUETOOTH_DISABLED'))
        ) {
          if (attempt > 0) {
            const detail = error instanceof Error ? error.message : 'Unknown BLE GATT error.';
            throw new BleTransportError('BLE_CONNECTION_FAILED', `BLE GATT operation failed: ${detail}`);
          }
          throw error;
        }
        await delay(300);
      }
    }
    throw lastError instanceof Error ? lastError : new Error('BLE operation failed.');
  }

  private assertGenerationCurrent(generation: number): void {
    if (generation !== this.connectionGeneration) {
      throw new BleTransportError('BLE_CONNECTION_FAILED', 'Bluetooth connection was interrupted.');
    }
  }

  private assertConnectionCurrent(device: Device, generation: number): void {
    if (generation !== this.connectionGeneration || this.device !== device) {
      throw new BleTransportError('BLE_CONNECTION_FAILED', 'Bluetooth connection was interrupted.');
    }
  }

  private async requestDeviceInfoOverCommand(device: Device): Promise<unknown> {
    const command: CommandEnvelope = {
      v: 1,
      id: 'init-info',
      cmd: 'device.info',
      p: {},
    };

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        unsubscribe();
        reject(new BleTransportError('INVALID_RESPONSE', 'BLE device.info response timed out.'));
      }, REQUEST_TIMEOUT_MS.ble);
      const unsubscribe = this.onResponse((response) => {
        if (response.id !== command.id) return;
        clearTimeout(timer);
        unsubscribe();
        if (response.ok) {
          resolve(response.p);
        } else {
          reject(
            new BleTransportError(
              'INVALID_RESPONSE',
              `BLE device.info rejected: ${response.err.code}`,
            ),
          );
        }
      });

      if (this.device !== device || this._state !== 'ready') {
        clearTimeout(timer);
        unsubscribe();
        reject(new BleTransportError('BLE_CONNECTION_FAILED', 'BLE: not connected'));
        return;
      }

      void this.send(command).catch((error: unknown) => {
        clearTimeout(timer);
        unsubscribe();
        reject(error);
      });
    });
  }

  private handleUnexpectedDisconnect(generation: number, reason?: string): void {
    if (generation !== this.connectionGeneration) return;
    const peripheralId = this.device?.id;
    this.connectionGeneration += 1;
    this.connectingPeripheralId = null;
    this.cleanupSubscriptions();
    this.device = null;
    this._state = 'disconnected';
    this.disconnectListeners.forEach((listener) => listener(sanitizeDisconnectReason(reason)));
    if (peripheralId) {
      void this.manager.cancelDeviceConnection(peripheralId).catch(() => undefined);
    }
  }

  private encode(obj: unknown): string {
    return Buffer.from(JSON.stringify(obj), 'utf-8').toString('base64');
  }

  private decode<T>(base64: string): T {
    return JSON.parse(Buffer.from(base64, 'base64').toString('utf-8')) as T;
  }
}

function sanitizeDisconnectReason(reason?: string): string {
  if (!reason) return 'Bluetooth connection was interrupted.';
  if (/could not change mtu|mtu size|notify change failed|gatt.*(133|257)|status.?133/i.test(reason)) {
    return 'Bluetooth connection was interrupted.';
  }
  return reason;
}

export function parseManufacturerDeviceId(manufacturerData: string | null | undefined): string | null {
  if (!manufacturerData) return null;
  try {
    const bytes = Buffer.from(manufacturerData, 'base64');
    const payload = bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xff
      ? bytes.subarray(2)
      : bytes;
    const identity = payload.toString('ascii').replace(/\0+$/, '').trim();
    return /^nexus-[0-9a-f]{6}$/i.test(identity) ? identity.toLowerCase() : null;
  } catch {
    return null;
  }
}

function delay(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}
