import { BleScanner, BleTransportError } from './BleTransport';
import { DeviceIdentityResolver } from './DeviceIdentityResolver';
import { MdnsDiscovery } from './MdnsDiscovery';
import { DiscoveredDevice } from '../types/device';

export type ChannelDiscoveryStatus =
  | 'idle'
  | 'scanning'
  | 'completed'
  | 'blocked'
  | 'permission_denied'
  | 'error';

export interface DiscoverySnapshot {
  status: 'idle' | 'scanning' | 'completed' | 'error';
  bleStatus: ChannelDiscoveryStatus;
  bleMessage: string | null;
  lanStatus: ChannelDiscoveryStatus;
  lanMessage: string | null;
  devices: DiscoveredDevice[];
  lastUpdatedAt: number | null;
}

type SnapshotListener = (snapshot: DiscoverySnapshot) => void;

export class DiscoveryManager {
  private resolver = new DeviceIdentityResolver();
  private listeners = new Set<SnapshotListener>();
  private generation = 0;
  private snapshot: DiscoverySnapshot = {
    status: 'idle',
    bleStatus: 'idle',
    bleMessage: null,
    lanStatus: 'idle',
    lanMessage: null,
    devices: [],
    lastUpdatedAt: null,
  };

  constructor(
    private readonly bleScanner = new BleScanner(),
    private readonly mdns = new MdnsDiscovery(),
  ) {}

  getSnapshot(): DiscoverySnapshot {
    return this.snapshot;
  }

  subscribe(listener: SnapshotListener): () => void {
    this.listeners.add(listener);
    listener(this.snapshot);
    return () => this.listeners.delete(listener);
  }

  setBlePermissionDenied(message: string): void {
    this.update({
      bleStatus: 'permission_denied',
      bleMessage: message,
      status: this.snapshot.lanStatus === 'scanning' ? 'scanning' : 'error',
    });
  }

  async refresh(timeoutMs = 10_000): Promise<void> {
    this.stop();
    const generation = ++this.generation;
    this.resolver.clear();
    this.update({
      status: 'scanning',
      bleStatus: 'scanning',
      bleMessage: 'Scanning for NEXUS BLE devices…',
      lanStatus: 'scanning',
      lanMessage: 'Checking mDNS (_nexus._tcp)…',
      devices: [],
      lastUpdatedAt: Date.now(),
    });

    await Promise.all([
      this.startBleDiscovery(timeoutMs, generation),
      this.startLanDiscovery(timeoutMs, generation),
    ]);
  }

  stop(): void {
    this.generation += 1;
    this.bleScanner.stopScan();
    this.mdns.stop();
    if (this.snapshot.status === 'scanning') {
      this.update({
        status: 'completed',
        bleStatus: this.snapshot.bleStatus === 'scanning' ? 'completed' : this.snapshot.bleStatus,
        lanStatus: this.snapshot.lanStatus === 'scanning' ? 'completed' : this.snapshot.lanStatus,
      });
    }
  }

  reset(): void {
    this.stop();
    this.resolver.clear();
    this.update({
      status: 'idle',
      bleStatus: 'idle',
      bleMessage: null,
      lanStatus: 'idle',
      lanMessage: null,
      devices: [],
      lastUpdatedAt: null,
    });
  }

  private async startBleDiscovery(timeoutMs: number, generation: number): Promise<void> {
    try {
      await this.bleScanner.startScan({
        timeoutMs,
        onFound: (candidate) => {
          if (generation !== this.generation) return;
          const devices = this.resolver.upsertBle(candidate);
          this.update({
            devices,
            lastUpdatedAt: Date.now(),
          });
        },
        onError: (err) => {
          if (generation !== this.generation) return;
          this.update({
            bleStatus: err.code === 'CONTRACT_BLOCKED' ? 'blocked' : 'error',
            bleMessage: err.message,
          });
          this.reconcileOverallStatus();
        },
        onTimeout: () => {
          if (generation !== this.generation) return;
          this.update({
            bleStatus: 'completed',
            bleMessage:
              this.snapshot.devices.some((d) => d.sources.ble)
                ? null
                : 'No NEXUS Bluetooth devices found.',
          });
          this.reconcileOverallStatus();
        },
      });
    } catch (err) {
      if (generation !== this.generation) return;
      const isBlocked = err instanceof BleTransportError && err.code === 'CONTRACT_BLOCKED';
      this.update({
        bleStatus: isBlocked ? 'blocked' : 'error',
        bleMessage: err instanceof Error ? err.message : 'BLE discovery failed',
      });
      this.reconcileOverallStatus();
    }
  }

  private async startLanDiscovery(timeoutMs: number, generation: number): Promise<void> {
    await this.mdns.start({
      onFound: (candidate) => {
        if (generation !== this.generation) return;
        const devices = this.resolver.upsertLan(candidate);
        this.update({
          devices,
          lastUpdatedAt: Date.now(),
        });
      },
      onError: (message) => {
        if (generation !== this.generation) return;
        const mdnsStatus = this.mdns.getStatus();
        this.update({
          lanStatus: mdnsStatus.supported ? 'error' : 'blocked',
          lanMessage: message,
        });
        this.reconcileOverallStatus();
      },
      onComplete: () => {
        if (generation !== this.generation) return;
        this.update({ lanStatus: 'completed', lanMessage: null });
        this.reconcileOverallStatus();
      },
    }, timeoutMs);
  }

  private reconcileOverallStatus(): void {
    const { bleStatus, lanStatus } = this.snapshot;
    if (bleStatus === 'scanning' || lanStatus === 'scanning') {
      return;
    }
    const anyError = bleStatus === 'error' || lanStatus === 'error' || bleStatus === 'permission_denied';
    this.update({
      status: anyError ? 'error' : 'completed',
    });
  }

  private update(patch: Partial<DiscoverySnapshot>): void {
    this.snapshot = { ...this.snapshot, ...patch };
    this.listeners.forEach((l) => l(this.snapshot));
  }
}
