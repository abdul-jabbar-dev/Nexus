/**
 * Per-device ConnectionManager and ConnectionManagerPool.
 *
 * Isolates BLE and LAN lifecycles, authentication state, bounded exponential
 * backoff reconnection, and deterministic transport routing per deviceId.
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

const LAN_ONLY: ReadonlySet<CommandName> = new Set(['wifi.set'] as const);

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

export class ConnectionManager {
  private readonly ble: BleTransport;
  private readonly lan: LanTransport;
  private snapshot: DeviceConnectionSnapshot;
  private snapshotListeners = new Set<SnapshotListener>();
  private eventListeners = new Set<EventListener>();
  private pending = new Map<string, PendingRequest>();
  private recentResults = new Map<string, ResponseEnvelope>();
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private preferredTransport: PreferredTransport = 'auto';
  private lastBlePeripheralId: string | null = null;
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

  async connectBle(peripheralId: string): Promise<void> {
    this.cancelReconnectTimer();
    this.lastBlePeripheralId = peripheralId;
    this.update({
      explicitlyDisconnected: false,
      bleState: 'connecting',
      connection: { status: 'connecting', transport: 'ble' },
      lastError: null,
    });

    try {
      await this.ble.connect(peripheralId);
      this.update({
        bleState: 'connected',
        connection: { status: 'online', activeTransport: this.resolveActiveTransport() },
        lastSyncedAt: Date.now(),
      });
    } catch (err) {
      const mapped = mapError(err);
      this.update({
        bleState: 'error',
        connection: { status: 'error', code: mapped.code, message: mapped.message },
        lastError: mapped,
      });
      throw err;
    }
  }

  async adoptLan(creds: LanCredentials): Promise<void> {
    this.lan.configure(creds);
    this.update({ lanState: 'connecting' });
    try {
      const reachable = await this.lan.verifyReachability();
      if (!reachable) {
        const err = { code: 'LAN_UNREACHABLE' as const, message: 'Device did not respond on LAN.' };
        this.update({ lanState: 'error', lastError: err });
        return;
      }
      this.lan.connectEvents();
      this.update({
        lanState: 'connected',
        connection: { status: 'online', activeTransport: this.resolveActiveTransport() },
        lastSyncedAt: Date.now(),
        lastError: null,
      });
    } catch (err) {
      const mapped = mapError(err);
      this.update({ lanState: 'error', lastError: mapped });
      throw err;
    }
  }

  /**
   * User-initiated Disconnect: stops sessions & retries while preserving the
   * saved device record and credentials for future manual reconnection.
   */
  async disconnect(): Promise<void> {
    this.cancelReconnectTimer();
    this.rejectAllPending(new Error('Disconnected by user'));
    await this.ble.disconnect();
    this.lan.disconnectEvents();
    this.update({
      explicitlyDisconnected: true,
      bleState: 'disconnected',
      lanState: 'disconnected',
      connection: { status: 'disconnected', reason: 'Disconnected by user' },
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
    const current = this.snapshot.connection;
    const prevAttempt = current.status === 'reconnecting' ? current.attempt : 0;
    const nextAttempt = prevAttempt + 1;

    if (nextAttempt > this.reconnectPolicy.maxAttempts) {
      this.update({
        connection: {
          status: 'offline',
          reason: reason ?? 'Device unreachable after maximum reconnect attempts.',
        },
      });
      return;
    }

    const delayMs = computeBackoffMs(nextAttempt, this.reconnectPolicy);
    const nextRetryAt = Date.now() + delayMs;
    this.update({
      connection: { status: 'reconnecting', attempt: nextAttempt, nextRetryAt, reason },
    });

    this.cancelReconnectTimer();
    this.reconnectTimer = setTimeout(() => {
      void this.attemptReconnect();
    }, delayMs);
  }

  async reconcileOnForeground(): Promise<void> {
    if (this.snapshot.explicitlyDisconnected) {
      return;
    }
    const { status } = this.snapshot.connection;
    if (status === 'offline' || status === 'reconnecting' || status === 'saved') {
      await this.attemptReconnect();
    }
  }

  async sendCommand<P>(cmd: CommandName, payload: P): Promise<ResponseEnvelope> {
    const envelope = createCommand(cmd, payload);
    const useLan = this.shouldUseLan(cmd);
    const timeoutMs = useLan ? REQUEST_TIMEOUT_MS.lan : REQUEST_TIMEOUT_MS.ble;

    if (useLan) {
      if (!this.lan.isConfigured) {
        throw new LanTransportError('LAN_UNREACHABLE', 'LAN not configured for this command');
      }
      return this.withRetry(() => this.lan.send(envelope, timeoutMs), envelope);
    }

    if (!this.ble.isConnected) {
      throw new BleTransportError('BLE_CONNECTION_FAILED', 'BLE is not connected');
    }
    return this.withRetry(() => this.sendBleAndAwait(envelope, timeoutMs), envelope);
  }

  private async attemptReconnect(): Promise<void> {
    if (this.snapshot.explicitlyDisconnected) return;
    if (this.lastBlePeripheralId) {
      try {
        await this.connectBle(this.lastBlePeripheralId);
        return;
      } catch (err) {
        if (err instanceof BleTransportError && err.code === 'CONTRACT_BLOCKED') {
          return;
        }
        this.scheduleReconnect(err instanceof Error ? err.message : 'Reconnect failed');
      }
    } else {
      this.update({
        connection: { status: 'offline', reason: 'No transport endpoint available to reconnect.' },
      });
    }
  }

  private shouldUseLan(cmd: CommandName): boolean {
    if (LAN_ONLY.has(cmd)) return true;
    if (this.preferredTransport === 'lan' && this.snapshot.lanState === 'connected') return true;
    if (this.preferredTransport === 'ble' && this.snapshot.bleState === 'connected') return false;
    if (this.snapshot.lanState === 'connected') return true;
    return false;
  }

  private resolveActiveTransport(): 'ble' | 'lan' {
    if (this.snapshot.lanState === 'connected' && this.preferredTransport !== 'ble') {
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
        connection: lanAlive
          ? { status: 'online', activeTransport: 'lan' }
          : this.snapshot.explicitlyDisconnected
            ? { status: 'disconnected', reason: 'Disconnected by user' }
            : { status: 'offline', reason: reason ?? 'Bluetooth link lost' },
      });
      if (!lanAlive && !this.snapshot.explicitlyDisconnected) {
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
          : { status: 'offline', reason: 'LAN connection closed' },
      });
    });
  }

  private async withRetry(
    attempt: () => Promise<ResponseEnvelope>,
    envelope: CommandEnvelope,
  ): Promise<ResponseEnvelope> {
    const cached = this.recentResults.get(envelope.id);
    if (cached) return cached;

    let lastErr: unknown;
    for (let i = 0; i <= MAX_RETRIES; i++) {
      try {
        const res = await attempt();
        this.cacheResult(envelope.id, res);
        this.update({ lastSyncedAt: Date.now() });
        return res;
      } catch (err) {
        lastErr = err;
        if (err instanceof BleTransportError && err.code === 'CONTRACT_BLOCKED') break;
        if (err instanceof LanTransportError && err.code === 'CONTRACT_BLOCKED') break;
        if (err instanceof LanTransportError && err.code === 'AUTH_FAILED') break;
      }
    }
    throw lastErr instanceof Error ? lastErr : new Error('Command failed after retries');
  }

  private sendBleAndAwait(envelope: CommandEnvelope, timeoutMs: number): Promise<ResponseEnvelope> {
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
    return { code: err.code, message: err.message };
  }
  return {
    code: 'UNKNOWN',
    message: err instanceof Error ? err.message : 'Unexpected connection error',
  };
}
