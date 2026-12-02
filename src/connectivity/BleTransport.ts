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

    if (!isBleContractVerified()) {
      throw new BleTransportError(
        'CONTRACT_BLOCKED',
        'BLE scan blocked: firmware GATT service UUIDs and advertisement contract are not yet verified.',
      );
    }

    const adapterState = await this.manager.state();
    if (adapterState !== State.PoweredOn) {
      throw new BleTransportError(
        'BLUETOOTH_DISABLED',
        `Bluetooth is not ready (current state: ${adapterState}). Please enable Bluetooth and try again.`,
      );
    }

    this.stopScan();
    this.seenInWindow.clear();
    this.scanning = true;

    const serviceUuid = FIRMWARE_CONTRACT.ble.serviceUuid;
    const prefix = FIRMWARE_CONTRACT.ble.advertisedNamePrefix;

    this.manager.startDeviceScan([serviceUuid], { allowDuplicates: true }, (error, device) => {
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
      if (this.scanning) {
        this.stopScan();
        onTimeout?.();
      }
    }, timeoutMs);
  }

  stopScan(): void {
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
  return {
    peripheralId: device.id,
    advertisedName: device.name ?? device.localName ?? null,
    rssi: typeof device.rssi === 'number' ? device.rssi : null,
    verifiedDeviceId: null, // Populated only after reading/verifying firmware identity.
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

  constructor(private readonly manager: BleManager = getSharedBleManager()) {}

  get state(): BleConnectionState {
    return this._state;
  }

  get isConnected(): boolean {
    return this._state === 'ready' && this.device !== null;
  }

  async connect(peripheralId: string): Promise<void> {
    if (!isBleContractVerified()) {
      throw new BleTransportError(
        'CONTRACT_BLOCKED',
        'BLE connection blocked: firmware GATT UUIDs and pairing/auth contract are not yet verified.',
      );
    }

    const adapterState = await this.manager.state();
    if (adapterState !== State.PoweredOn) {
      throw new BleTransportError(
        'BLUETOOTH_DISABLED',
        `Bluetooth is disabled (${adapterState}).`,
      );
    }

    this._state = 'connecting';
    try {
      const device = await this.manager.connectToDevice(peripheralId, { requestMTU: 247 });
      await device.discoverAllServicesAndCharacteristics();
      this.device = device;

      this.disconnectSub?.remove();
      this.disconnectSub = this.manager.onDeviceDisconnected(device.id, (err) => {
        this.cleanupSubscriptions();
        this.device = null;
        this._state = 'disconnected';
        this.disconnectListeners.forEach((l) => l(err?.message));
      });

      this._state = 'authenticating';
      const { serviceUuid, characteristics } = FIRMWARE_CONTRACT.ble;

      this.responseSub = device.monitorCharacteristicForService(
        serviceUuid,
        characteristics.response,
        (error, characteristic) => {
          if (error || !characteristic?.value) return;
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

      this.eventSub = device.monitorCharacteristicForService(
        serviceUuid,
        characteristics.event,
        (error, characteristic) => {
          if (error || !characteristic?.value) return;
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

      this._state = 'ready';
    } catch (err) {
      await this.disconnect();
      if (err instanceof BleTransportError) throw err;
      throw new BleTransportError(
        'BLE_CONNECTION_FAILED',
        err instanceof Error ? err.message : 'Failed to connect over BLE',
      );
    }
  }

  async disconnect(): Promise<void> {
    this.cleanupSubscriptions();
    if (this.device) {
      await this.manager.cancelDeviceConnection(this.device.id).catch(() => undefined);
    }
    this.device = null;
    this._state = 'disconnected';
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
    await this.device.writeCharacteristicWithResponseForService(
      serviceUuid,
      characteristics.command,
      payload,
    );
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

    const { serviceUuid, characteristics } = FIRMWARE_CONTRACT.ble;
    const characteristic = await this.device.readCharacteristicForService(
      serviceUuid,
      characteristics.deviceInfo,
    );
    if (!characteristic?.value) {
      throw new BleTransportError('INVALID_RESPONSE', 'BLE: empty deviceInfo characteristic');
    }
    try {
      return this.decode<unknown>(characteristic.value);
    } catch {
      throw new BleTransportError('INVALID_RESPONSE', 'BLE: malformed JSON in deviceInfo');
    }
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

  private encode(obj: unknown): string {
    return Buffer.from(JSON.stringify(obj), 'utf-8').toString('base64');
  }

  private decode<T>(base64: string): T {
    return JSON.parse(Buffer.from(base64, 'base64').toString('utf-8')) as T;
  }
}
