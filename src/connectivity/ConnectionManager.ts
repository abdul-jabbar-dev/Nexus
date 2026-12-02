/**
 * Per-device ConnectionManager and ConnectionManagerPool.
 *
 * Isolates BLE and LAN lifecycles, authentication state, bounded exponential
 * persistent capped-backoff reconnection, and deterministic transport routing per deviceId.
 */
import { BleTransport, BleTransportError } from './BleTransport';
import { LanCredentials, LanTransport, LanTransportError } from './LanTransport';
import {
  CommandEnvelope,
  CommandName,
  createCommand,
  EventEnvelope,
  MAX_RETRIES,
  PendingRequest,
  REQUEST_TIMEOUT_MS,
  ResponseEnvelope,
} from '../protocol/envelope';
import {
  ConnectionErrorCode,
  DeviceConnectionSnapshot,
  PreferredTransport,
} from '../types/connection';

const BLE_ONLY: ReadonlySet<CommandName> = new Set([
  'lan.credentials',
  'wifi.set',
  'wifi.status',
  'system.factory_reset',
] as const);

export interface ReconnectPolicy {
  maxAttempts: number;
  baseDelayMs: number;
  maxDelayMs: number;
  jitterRatio: number;
}

export const DEFAULT_RECONNECT_POLICY: ReconnectPolicy = {
  maxAttempts: 5,
  baseDelayMs: 1_500,
  maxDelayMs: 30_000,
  jitterRatio: 0.2,
};

export function computeBackoffMs(
  attempt: number,
  policy: ReconnectPolicy = DEFAULT_RECONNECT_POLICY,
  randomFn: () => number = Math.random,
): number {
  const exp = Math.min(policy.maxDelayMs, policy.baseDelayMs * Math.pow(2, Math.max(0, attempt - 1)));
  const jitterRange = exp * policy.jitterRatio;
  const jitter = (randomFn() * 2 - 1) * jitterRange;
  return Math.max(250, Math.round(exp + jitter));
}

type SnapshotListener = (snapshot: DeviceConnectionSnapshot) => void;
type EventListener = (evt: EventEnvelope) => void;
type BleReconnectListener = () => void;

export class ConnectionManager {
  private readonly ble: BleTransport;
  private readonly lan: LanTransport;
  private snapshot: DeviceConnectionSnapshot;
  private snapshotListeners = new Set<SnapshotListener>();
  private eventListeners = new Set<EventListener>();
  private bleReconnectListeners = new Set<BleReconnectListener>();
  private pending = new Map<string, PendingRequest>();
  private recentResults = new Map<string, ResponseEnvelope>();
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private preferredTransport: PreferredTransport = 'auto';
  private lastBlePeripheralId: string | null = null;
  private lastLanCredentials: LanCredentials | null = null;
  private reconnectAttempt = 0;
  private connectingBlePromise: Promise<void> | null = null;
  private connectingBlePeripheralId: string | null = null;
  private connectingBleGeneration: number | null = null;
  private lifecycleGeneration = 0;
  private lanLifecycleGeneration = 0;
  private connectingLanGeneration: number | null = null;
  private connectingLanPromise: Promise<void> | null = null;
  private bleCommandQueue: Promise<void> = Promise.resolve();
  private lastBleWriteAt = 0;
  private hasWrittenBleCommand = false;
  private unsubBleResponse: (() => void) | null = null;
  private unsubBleEvent: (() => void) | null = null;
  private unsubBleDisconnect: (() => void) | null = null;
  private unsubLanEvent: (() => void) | null = null;
  private unsubLanClose: (() => void) | null = null;

  constructor(
    private _deviceId: string,
    private readonly reconnectPolicy: ReconnectPolicy = DEFAULT_RECONNECT_POLICY,
    bleTransport?: BleTransport,
    lanTransport?: LanTransport,
  ) {
    this.ble = bleTransport ?? new BleTransport();
    this.lan = lanTransport ?? new LanTransport();
    this.snapshot = {
      deviceId: _deviceId,
      connection: { status: 'saved' },
      bleState: 'disconnected',
      lanState: 'disconnected',
      bleRssi: null,
      lastError: null,
      lastSyncedAt: null,
      explicitlyDisconnected: false,
    };
    this.bindTransportListeners();
  }

  get deviceId(): string {
    return this._deviceId;
  }

  adoptDeviceId(verifiedDeviceId: string): void {
    this._deviceId = verifiedDeviceId;
    this.update({ deviceId: verifiedDeviceId });
  }

  async readBleDeviceInfo(): Promise<unknown> {
    return this.ble.readDeviceInfo();
  }

  async refreshBleRssi(): Promise<number | null> {
    const rssi = await this.ble.readRssi();
    this.update({ bleRssi: rssi });
    return rssi;
  }

  markSynced(at = Date.now()): void {
    this.update({ lastSyncedAt: at });
  }

  getSnapshot(): DeviceConnectionSnapshot {
    return this.snapshot;
  }

  setPreferredTransport(preferred: PreferredTransport): void {
    this.preferredTransport = preferred;
  }

  onSnapshotChange(listener: SnapshotListener): () => void {
    this.snapshotListeners.add(listener);
    listener(this.snapshot);
    return () => this.snapshotListeners.delete(listener);
  }

  onEvent(listener: EventListener): () => void {
    this.eventListeners.add(listener);
    return () => this.eventListeners.delete(listener);
  }

  onBleReconnected(listener: BleReconnectListener): () => void {
    this.bleReconnectListeners.add(listener);
    return () => this.bleReconnectListeners.delete(listener);
  }

  async connectBle(peripheralId: string): Promise<void> {
    if (
      this.snapshot.bleState === 'connected' &&
      this.lastBlePeripheralId === peripheralId &&
      this.ble.isConnected
    ) {
      return;
    }
    if (this.connectingBlePromise) {
      if (
        this.connectingBleGeneration === this.lifecycleGeneration &&
        this.connectingBlePeripheralId === peripheralId
      ) {
        return this.connectingBlePromise;
      }
      await this.connectingBlePromise.catch(() => undefined);
      return this.connectBle(peripheralId);
    }

    const generation = ++this.lifecycleGeneration;
    this.cancelReconnectTimer();
    this.lastBlePeripheralId = peripheralId;
    this.connectingBlePeripheralId = peripheralId;
    this.connectingBleGeneration = generation;
    this.update({
      explicitlyDisconnected: false,
      bleState: 'connecting',
      connection:
        this.snapshot.lanState === 'connected'
          ? { status: 'online', activeTransport: 'lan' }
          : { status: 'connecting', transport: 'ble' },
      lastError: null,
    });

    const run = async () => {
      try {
        await this.ble.connect(peripheralId);
        if (generation !== this.lifecycleGeneration || this.snapshot.explicitlyDisconnected) return;
        this.update({
          bleState: 'connected',
          connection: { status: 'online', activeTransport: this.resolveActiveTransport({ bleState: 'connected' }) },
          lastSyncedAt: Date.now(),
        });
      } catch (err) {
        const mapped = mapError(err);
        if (generation !== this.lifecycleGeneration) throw err;
        if (this.snapshot.explicitlyDisconnected) {
          this.update({ bleState: 'disconnected' });
          throw err;
        }
        const lanAlive = this.snapshot.lanState === 'connected';
        this.update({
          bleState: 'error',
          connection: lanAlive
            ? { status: 'online', activeTransport: 'lan' }
            : { status: 'error', code: mapped.code, message: mapped.message },
          lastError: lanAlive ? null : mapped,
        });
        throw err;
      } finally {
        if (generation === this.lifecycleGeneration) {
          this.connectingBlePromise = null;
          this.connectingBlePeripheralId = null;
          this.connectingBleGeneration = null;
        }
      }
    };

    this.connectingBlePromise = run();
    return this.connectingBlePromise;
  }

  async adoptLan(creds: LanCredentials): Promise<void> {
    if (this.connectingLanPromise) {
      if (this.connectingLanGeneration !== this.lanLifecycleGeneration) {
        await this.connectingLanPromise.catch(() => undefined);
        return this.adoptLan(creds);
      }
      return this.connectingLanPromise;
    }
    if (this.snapshot.lanState === 'connected' && this.lan.baseUrl === creds.baseUrl) {
      return;
    }

    this.cancelReconnectTimer();
    const generation = ++this.lanLifecycleGeneration;
    this.lastLanCredentials = creds;
    this.lan.configure(creds);
    this.update({ explicitlyDisconnected: false, lanState: 'connecting', lastError: null });

    const run = async () => {
      try {
        const reachable = await this.lan.verifyReachability(undefined, this.deviceId);
        if (generation !== this.lanLifecycleGeneration || this.snapshot.explicitlyDisconnected) return;
        if (!reachable) {
          const err = { code: 'LAN_UNREACHABLE' as const, message: 'Device did not respond on LAN.' };
          this.update({ lanState: 'error', lastError: err });
          throw new LanTransportError(err.code, err.message);
        }
        this.lan.connectEvents();
        if (generation !== this.lanLifecycleGeneration || this.snapshot.explicitlyDisconnected) {
          this.lan.disconnectEvents();
          return;
        }
        this.update({
          lanState: 'connected',
          connection: { status: 'online', activeTransport: this.resolveActiveTransport({ lanState: 'connected' }) },
          lastSyncedAt: Date.now(),
          lastError: null,
        });
      } catch (err) {
        const mapped = mapError(err);
        if (generation !== this.lanLifecycleGeneration) throw err;
        if (this.snapshot.explicitlyDisconnected) {
          this.update({ lanState: 'disconnected' });
          throw err;
        }
        this.update({ lanState: 'error', lastError: mapped });
        this.scheduleReconnect(mapped.message);
        throw err;
      } finally {
        if (generation === this.lanLifecycleGeneration) {
          this.connectingLanPromise = null;
          this.connectingLanGeneration = null;
        }
      }
    };

    this.connectingLanGeneration = generation;
    this.connectingLanPromise = run();
    return this.connectingLanPromise;
  }

  /**
   * User-initiated Disconnect: stops sessions & retries while preserving the
   * saved device record and credentials for future manual reconnection.
   */
  async disconnect(): Promise<void> {
    const generation = ++this.lifecycleGeneration;
    this.lanLifecycleGeneration += 1;
    this.cancelReconnectTimer();
    this.rejectAllPending(new Error('Disconnected by user'));
    this.update({
      explicitlyDisconnected: true,
      connection: { status: 'disconnected', reason: 'Disconnected by user' },
    });
    await this.ble.disconnect();
    this.lan.disconnectEvents();
    if (generation === this.lifecycleGeneration) {
      this.connectingBlePromise = null;
      this.connectingBlePeripheralId = null;
      this.connectingBleGeneration = null;
      this.connectingLanPromise = null;
      this.connectingLanGeneration = null;
      this.update({
        bleState: 'disconnected',
        lanState: 'disconnected',
        bleRssi: null,
        connection: { status: 'disconnected', reason: 'Disconnected by user' },
      });
    }
  }

  clearLanEndpoint(): void {
    this.lastLanCredentials = null;
    this.lan.clearConfiguration();
    const bleAlive = this.snapshot.bleState === 'connected';
    this.update({
      lanState: 'disconnected',
      connection: bleAlive
        ? { status: 'online', activeTransport: 'ble' }
        : this.snapshot.explicitlyDisconnected
          ? { status: 'disconnected', reason: 'Disconnected by user' }
          : { status: 'offline', reason: 'No LAN endpoint available.' },
    });
  }

  /**
   * Forget Device cleanup: cancels retries, closes sessions, clears LAN config.
   */
  async dispose(): Promise<void> {
    this.cancelReconnectTimer();
    this.rejectAllPending(new Error('Device removed'));
    await this.ble.disconnect();
    this.lan.clearConfiguration();
    this.unsubBleResponse?.();
    this.unsubBleEvent?.();
    this.unsubBleDisconnect?.();
    this.unsubLanEvent?.();
    this.unsubLanClose?.();
  }

  scheduleReconnect(reason?: string): void {
    if (this.snapshot.explicitlyDisconnected) {
      return;
    }
    // maxAttempts caps the backoff tier; retries continue until explicit disconnect.
    const nextAttempt = Math.min(
      this.reconnectAttempt + 1,
      Math.max(1, this.reconnectPolicy.maxAttempts),
    );
    this.reconnectAttempt = nextAttempt;
    const hasLiveTransport =
      this.snapshot.bleState === 'connected' || this.snapshot.lanState === 'connected';

    const delayMs = computeBackoffMs(nextAttempt, this.reconnectPolicy);
    const nextRetryAt = Date.now() + delayMs;
    this.update(
      hasLiveTransport
        ? {
            connection: {
              status: 'online',
              activeTransport: this.resolveActiveTransport(),
            },
          }
        : {
            connection: { status: 'reconnecting', attempt: nextAttempt, nextRetryAt, reason },
          },
    );

    this.cancelReconnectTimer();
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      void this.attemptReconnect();
    }, delayMs);
  }

  async reconcileOnForeground(): Promise<void> {
    if (this.snapshot.explicitlyDisconnected) {
      return;
    }
    const { status } = this.snapshot.connection;
    const missingConfiguredTransport =
      (this.lastBlePeripheralId !== null && this.snapshot.bleState !== 'connected') ||
      (this.lastLanCredentials !== null && this.snapshot.lanState !== 'connected');
    if (
      missingConfiguredTransport ||
      status === 'offline' ||
      status === 'reconnecting' ||
      status === 'saved'
    ) {
      await this.attemptReconnect();
    }
  }

  async sendCommand<P>(cmd: CommandName, payload: P): Promise<ResponseEnvelope> {
    const envelope = createCommand(cmd, payload);
    const primary = this.shouldUseLan(cmd) ? 'lan' : 'ble';
    const fallback = primary === 'lan' ? 'ble' : 'lan';

    try {
      return await this.sendOverTransport(primary, envelope);
    } catch (primaryError) {
      if (BLE_ONLY.has(cmd) || !this.isTransportConnected(fallback)) {
        throw primaryError;
      }
      return this.sendOverTransport(fallback, envelope);
    }
  }

  private async attemptReconnect(): Promise<void> {
    if (this.snapshot.explicitlyDisconnected) return;
    const attempts: Promise<void>[] = [];
    let reconnectingBle = false;
    if (this.lastBlePeripheralId && this.snapshot.bleState !== 'connected') {
      reconnectingBle = true;
      attempts.push(this.connectBle(this.lastBlePeripheralId));
    }
    if (this.lastLanCredentials && this.snapshot.lanState !== 'connected') {
      attempts.push(this.adoptLan(this.lastLanCredentials));
    }
    if (attempts.length === 0) {
      if (this.snapshot.bleState === 'connected' || this.snapshot.lanState === 'connected') {
        this.update({
          connection: {
            status: 'online',
            activeTransport: this.resolveActiveTransport(),
          },
        });
        return;
      }
      this.update({
        connection: { status: 'offline', reason: 'No transport endpoint available to reconnect.' },
      });
      return;
    }

    const results = await Promise.allSettled(attempts);
    if (
      reconnectingBle &&
      this.snapshot.bleState === 'connected' &&
      this.lastBlePeripheralId
    ) {
      this.bleReconnectListeners.forEach((listener) => listener());
    }
    const bleNeedsReconnect =
      this.lastBlePeripheralId !== null && this.snapshot.bleState !== 'connected';
    const lanNeedsReconnect =
      this.lastLanCredentials !== null && this.snapshot.lanState !== 'connected';
    if (!bleNeedsReconnect && !lanNeedsReconnect) {
      this.reconnectAttempt = 0;
      return;
    }

    const failures = results
      .filter((result): result is PromiseRejectedResult => result.status === 'rejected')
      .map((result) => result.reason);
    if (!this.reconnectTimer) {
      this.scheduleReconnect(
        failures.map((err) => (err instanceof Error ? err.message : 'Reconnect failed')).join('; ') ||
          'A configured transport is still unavailable.',
      );
    }
  }

  private shouldUseLan(cmd: CommandName): boolean {
    if (BLE_ONLY.has(cmd)) return false;
    if (this.preferredTransport === 'lan' && this.snapshot.lanState === 'connected') return true;
    if (this.preferredTransport === 'ble' && this.snapshot.bleState === 'connected') return false;
    if (this.snapshot.lanState === 'connected') return true;
    return false;
  }

  private isTransportConnected(transport: 'ble' | 'lan'): boolean {
    return transport === 'ble'
      ? this.snapshot.bleState === 'connected' && this.ble.isConnected
      : this.snapshot.lanState === 'connected' && this.lan.isConfigured;
  }

  private async sendOverTransport(
    transport: 'ble' | 'lan',
    envelope: CommandEnvelope,
  ): Promise<ResponseEnvelope> {
    if (transport === 'lan') {
      if (!this.isTransportConnected('lan')) {
        throw new LanTransportError('LAN_UNREACHABLE', 'LAN is not connected');
      }
      return this.withRetry(
        () => this.lan.send(envelope, REQUEST_TIMEOUT_MS.lan),
        envelope,
      );
    }
    if (!this.isTransportConnected('ble')) {
      throw new BleTransportError('BLE_CONNECTION_FAILED', 'BLE is not connected');
    }
    return this.enqueueBleCommand(() =>
      this.withRetry(
        () => this.sendBleAndAwait(envelope, REQUEST_TIMEOUT_MS.ble),
        envelope,
        1,
        250,
      ),
    );
  }

  private resolveActiveTransport(override?: {
    bleState?: DeviceConnectionSnapshot['bleState'];
    lanState?: DeviceConnectionSnapshot['lanState'];
  }): 'ble' | 'lan' | 'hybrid' {
    const ble = override?.bleState ?? this.snapshot.bleState;
    const lan = override?.lanState ?? this.snapshot.lanState;
    if (ble === 'connected' && lan === 'connected') {
      return 'hybrid';
    }
    if (lan === 'connected') {
      return 'lan';
    }
    return 'ble';
  }

  private bindTransportListeners(): void {
    this.unsubBleResponse = this.ble.onResponse((res) => this.handleResponse(res));
    this.unsubBleEvent = this.ble.onEvent((evt) => {
      this.eventListeners.forEach((l) => l(evt));
    });
    this.unsubBleDisconnect = this.ble.onDisconnected((reason) => {
      this.rejectAllPending(new Error(reason ?? 'BLE disconnected'));
      const lanAlive = this.snapshot.lanState === 'connected';
      this.update({
        bleState: 'disconnected',
        bleRssi: null,
        connection: lanAlive
          ? { status: 'online', activeTransport: 'lan' }
          : this.snapshot.explicitlyDisconnected
            ? { status: 'disconnected', reason: 'Disconnected by user' }
            : { status: 'offline', reason: reason ?? 'Bluetooth link lost' },
      });
      if (this.lastBlePeripheralId && !this.snapshot.explicitlyDisconnected) {
        this.scheduleReconnect(reason ?? 'Bluetooth link lost');
      }
    });

    this.unsubLanEvent = this.lan.onEvent((evt) => {
      this.eventListeners.forEach((l) => l(evt));
    });
    this.unsubLanClose = this.lan.onClose(() => {
      const bleAlive = this.snapshot.bleState === 'connected';
      this.update({
        lanState: 'disconnected',
        connection: bleAlive
          ? { status: 'online', activeTransport: 'ble' }
          : this.snapshot.explicitlyDisconnected
            ? { status: 'disconnected', reason: 'Disconnected by user' }
            : { status: 'offline', reason: 'LAN connection closed' },
      });
      if (this.lastLanCredentials && !this.snapshot.explicitlyDisconnected) {
        this.scheduleReconnect('LAN connection closed');
      }
    });
  }

  private async withRetry(
    attempt: () => Promise<ResponseEnvelope>,
    envelope: CommandEnvelope,
    maxRetries = MAX_RETRIES,
    retryDelayMs = 0,
  ): Promise<ResponseEnvelope> {
    const cached = this.recentResults.get(envelope.id);
    if (cached) return cached;

    let lastErr: unknown;
    for (let i = 0; i <= maxRetries; i++) {
      try {
        const res = await attempt();
        this.cacheResult(envelope.id, res);
        this.update({ lastSyncedAt: Date.now() });
        return res;
      } catch (err) {
        lastErr = err;
        if (err instanceof BleTransportError && err.code === 'CONTRACT_BLOCKED') break;
        if (err instanceof BleTransportError && err.code === 'BLE_CONNECTION_FAILED') break;
        if (err instanceof LanTransportError && err.code === 'CONTRACT_BLOCKED') break;
        if (err instanceof LanTransportError && err.code === 'AUTH_FAILED') break;
        if (i < maxRetries && retryDelayMs > 0) {
          await delay(retryDelayMs * (i + 1));
        }
      }
    }
    throw lastErr instanceof Error ? lastErr : new Error('Command failed after retries');
  }

  private async sendBleAndAwait(
    envelope: CommandEnvelope,
    timeoutMs: number,
  ): Promise<ResponseEnvelope> {
    if (this.hasWrittenBleCommand) {
      const spacing = Math.max(0, 50 - (Date.now() - this.lastBleWriteAt));
      if (spacing > 0) await delay(spacing);
    }
    this.hasWrittenBleCommand = true;
    this.lastBleWriteAt = Date.now();

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(envelope.id);
        reject(new Error(`BLE command timed out: ${envelope.cmd}`));
      }, timeoutMs);

      this.pending.set(envelope.id, {
        id: envelope.id,
        cmd: envelope.cmd,
        sentAt: Date.now(),
        attempt: 1,
        resolve: (res) => {
          clearTimeout(timer);
          resolve(res);
        },
        reject: (err) => {
          clearTimeout(timer);
          reject(err);
        },
      });

      this.ble.send(envelope).catch((err) => {
        clearTimeout(timer);
        this.pending.delete(envelope.id);
        reject(err);
      });
    });
  }

  private enqueueBleCommand<T>(operation: () => Promise<T>): Promise<T> {
    const queued = this.bleCommandQueue.then(operation);
    this.bleCommandQueue = queued.then(
      () => undefined,
      () => undefined,
    );
    return queued;
  }

  private handleResponse(res: ResponseEnvelope): void {
    const req = this.pending.get(res.id);
    if (!req) return;
    this.pending.delete(res.id);
    req.resolve(res);
  }

  private rejectAllPending(err: Error): void {
    for (const req of this.pending.values()) {
      req.reject(err);
    }
    this.pending.clear();
  }

  private cacheResult(id: string, res: ResponseEnvelope): void {
    this.recentResults.set(id, res);
    if (this.recentResults.size > 32) {
      const oldest = this.recentResults.keys().next().value;
      if (oldest) this.recentResults.delete(oldest);
    }
  }

  private cancelReconnectTimer(): void {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private update(patch: Partial<DeviceConnectionSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...patch };
    this.snapshotListeners.forEach((l) => l(this.snapshot));
  }
}

export class ConnectionManagerPool {
  private managers = new Map<string, ConnectionManager>();

  getOrCreate(deviceId: string): ConnectionManager {
    let mgr = this.managers.get(deviceId);
    if (!mgr) {
      mgr = new ConnectionManager(deviceId);
      this.managers.set(deviceId, mgr);
    }
    return mgr;
  }

  get(deviceId: string): ConnectionManager | undefined {
    return this.managers.get(deviceId);
  }

  async register(deviceId: string, mgr: ConnectionManager): Promise<void> {
    const existing = this.managers.get(deviceId);
    if (existing && existing !== mgr) {
      await existing.dispose();
    }
    mgr.adoptDeviceId(deviceId);
    this.managers.set(deviceId, mgr);
  }

  async remove(deviceId: string): Promise<void> {
    const mgr = this.managers.get(deviceId);
    if (mgr) {
      await mgr.dispose();
      this.managers.delete(deviceId);
    }
  }

  async reconcileAllOnForeground(): Promise<void> {
    await Promise.all(
      Array.from(this.managers.values()).map((mgr) => mgr.reconcileOnForeground()),
    );
  }
}

function mapError(err: unknown): { code: ConnectionErrorCode; message: string } {
  if (err instanceof BleTransportError || err instanceof LanTransportError) {
    if (err instanceof BleTransportError) {
      if (err.code === 'BLUETOOTH_DISABLED') {
        return { code: err.code, message: 'Bluetooth is off. Turn it on and try again.' };
      }
      if (err.code === 'BLE_CONNECTION_FAILED') {
        return {
          code: err.code,
          message: 'Could not connect to NEXUS over Bluetooth. Keep the device nearby and try again.',
        };
      }
      if (/could not change mtu|notify change failed|mtu size/i.test(err.message)) {
        return {
          code: 'BLE_CONNECTION_FAILED',
          message: 'Bluetooth setup was interrupted. Try connecting again.',
        };
      }
    }
    return { code: err.code, message: err.message };
  }
  if (err instanceof Error && /could not change mtu|notify change failed|mtu size/i.test(err.message)) {
    return {
      code: 'BLE_CONNECTION_FAILED',
      message: 'Bluetooth setup was interrupted. Try connecting again.',
    };
  }
  return {
    code: 'UNKNOWN',
    message: err instanceof Error
      ? 'Connection failed. Check that NEXUS is nearby and try again.'
      : 'Unexpected connection error',
  };
}

function delay(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}
