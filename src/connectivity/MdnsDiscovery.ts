import type Zeroconf from 'react-native-zeroconf';
import type { Service } from 'react-native-zeroconf';
import { FIRMWARE_CONTRACT, isLanContractVerified } from '../protocol/firmwareContract';
import { LanDiscoveryCandidate } from '../types/device';

export interface MdnsDiscoveryCallbacks {
  onFound: (candidate: LanDiscoveryCandidate) => void;
  onError: (message: string) => void;
  onComplete?: () => void;
}

export interface MdnsDiscoveryStatus {
  supported: boolean;
  reason: string | null;
}

type ZeroconfConstructor = new () => Zeroconf;

/**
 * Resolves the frozen NEXUS mDNS TXT contract through the native Bonjour/DNS-SD
 * implementation. Missing native linking is reported as an unavailable channel.
 */
export class MdnsDiscovery {
  private active = false;
  private client: Zeroconf | null = null;
  private callbacks: MdnsDiscoveryCallbacks | null = null;
  private completionTimer: ReturnType<typeof setTimeout> | null = null;
  private resolvedListener: ((service: Service) => void) | null = null;
  private errorListener: ((error: Error) => void) | null = null;
  private initializationError: string | null = null;

  getStatus(): MdnsDiscoveryStatus {
    if (!isLanContractVerified()) {
      return {
        supported: false,
        reason: `mDNS (${FIRMWARE_CONTRACT.lan.mdnsServiceType}) is blocked until the firmware LAN/TXT contract is verified.`,
      };
    }

    try {
      this.getClient();
      return { supported: true, reason: null };
    } catch (error) {
      const reason =
        error instanceof Error ? error.message : 'react-native-zeroconf native module unavailable.';
      return { supported: false, reason };
    }
  }

  async start(callbacks: MdnsDiscoveryCallbacks, timeoutMs = 10_000): Promise<void> {
    this.stop();
    this.callbacks = callbacks;

    try {
      const client = this.getClient();
      this.resolvedListener = (service) => {
        const candidate = parseNexusService(service);
        if (candidate) callbacks.onFound(candidate);
      };
      this.errorListener = (error) => {
        callbacks.onError(`mDNS discovery failed: ${error.message}`);
      };

      client.on('resolved', this.resolvedListener);
      client.on('error', this.errorListener);
      client.scan({
        type: 'nexus',
        protocol: 'tcp',
        domain: 'local.',
      });
      this.active = true;
      this.completionTimer = setTimeout(() => {
        this.stop();
        callbacks.onComplete?.();
      }, timeoutMs);
    } catch (error) {
      this.removeListeners();
      this.active = false;
      callbacks.onError(
        error instanceof Error ? error.message : 'mDNS discovery could not be started.',
      );
    }
  }

  stop(): void {
    if (this.completionTimer) {
      clearTimeout(this.completionTimer);
      this.completionTimer = null;
    }
    if (this.active) {
      this.client?.stop();
    }
    this.active = false;
    this.removeListeners();
    this.callbacks = null;
  }

  isRunning(): boolean {
    return this.active;
  }

  private getClient(): Zeroconf {
    if (this.client) return this.client;
    if (this.initializationError) throw new Error(this.initializationError);
    try {
      const loaded = require('react-native-zeroconf') as
        | { default?: ZeroconfConstructor }
        | ZeroconfConstructor;
      const Constructor =
        typeof loaded === 'function'
          ? loaded
          : loaded.default;
      if (!Constructor) throw new Error('react-native-zeroconf did not export a native client.');
      this.client = new Constructor();
      return this.client;
    } catch (error) {
      this.initializationError =
        error instanceof Error
          ? error.message
          : 'react-native-zeroconf native module unavailable.';
      throw new Error(this.initializationError);
    }
  }

  private removeListeners(): void {
    if (!this.client) return;
    if (this.resolvedListener) this.client.removeListener('resolved', this.resolvedListener);
    if (this.errorListener) this.client.removeListener('error', this.errorListener);
    this.resolvedListener = null;
    this.errorListener = null;
  }
}

function parseNexusService(service: Service): LanDiscoveryCandidate | null {
  const id = service.txt.id?.trim().toLowerCase();
  const name = service.txt.name?.trim();
  const model = service.txt.model?.trim();
  const firmwareVersion = service.txt.fw?.trim();
  if (
    service.port !== 80 ||
    service.txt.v !== '1' ||
    !id ||
    !/^nexus-[a-f0-9]{6}$/.test(id) ||
    !name?.startsWith('NEXUS-') ||
    !model ||
    !firmwareVersion
  ) {
    return null;
  }

  const ip = service.ipv4?.[0] ?? service.addresses.find((address) => !address.includes(':'));
  if (!ip) return null;
  const hostname = service.host.replace(/\.$/, '').toLowerCase() || null;

  return {
    ip,
    port: service.port,
    hostname,
    serviceName: service.name,
    verifiedDeviceId: id,
    deviceName: name,
    model,
    firmwareVersion,
    seenAt: Date.now(),
  };
}
