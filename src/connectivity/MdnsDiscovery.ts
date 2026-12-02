import { FIRMWARE_CONTRACT, isLanContractVerified } from '../protocol/firmwareContract';
import { LanDiscoveryCandidate } from '../types/device';

export interface MdnsDiscoveryCallbacks {
  onFound: (candidate: LanDiscoveryCandidate) => void;
  onError: (message: string) => void;
}

export interface MdnsDiscoveryStatus {
  supported: boolean;
  reason: string | null;
}

/**
 * mDNS (_nexus._tcp) discovery abstraction.
 *
 * Audit finding: None of the installed dependencies in package.json provide
 * Android NsdManager / mDNS browsing. Enabling live mDNS discovery requires
 * either a small Android NsdManager native module or `react-native-zeroconf`
 * (plus CHANGE_WIFI_MULTICAST_STATE in AndroidManifest.xml) AND the verified
 * firmware mDNS TXT record contract.
 *
 * This module does NOT perform arbitrary subnet scanning or fabricate results.
 */
export class MdnsDiscovery {
  private active = false;

  getStatus(): MdnsDiscoveryStatus {
    if (!isLanContractVerified()) {
      return {
        supported: false,
        reason: `mDNS (${FIRMWARE_CONTRACT.lan.mdnsServiceType}) is blocked until the firmware LAN/TXT contract is verified and an Android NsdManager module is linked.`,
      };
    }
    return {
      supported: false,
      reason: `No mDNS native module (Android NsdManager / react-native-zeroconf) is linked for ${FIRMWARE_CONTRACT.lan.mdnsServiceType}.`,
    };
  }

  async start(callbacks: MdnsDiscoveryCallbacks): Promise<void> {
    const status = this.getStatus();
    if (!status.supported) {
      this.active = false;
      callbacks.onError(status.reason ?? 'mDNS discovery unavailable');
      return;
    }
    this.active = true;
  }

  stop(): void {
    this.active = false;
  }

  isRunning(): boolean {
    return this.active;
  }
}
