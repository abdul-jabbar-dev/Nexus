import {
  BleDiscoveryCandidate,
  DiscoveredDevice,
  LanDiscoveryCandidate,
} from '../types/device';

/**
 * Resolves and merges BLE and LAN discovery candidates into unified device
 * records.
 *
 * Strict rule: BLE and LAN candidates are merged ONLY when both carry the same
 * non-empty, verified firmware Device ID. BLE MAC addresses and LAN hostnames
 * are never assumed to be equivalent.
 */
export class DeviceIdentityResolver {
  private bleByPeripheral = new Map<string, BleDiscoveryCandidate>();
  private lanByEndpoint = new Map<string, LanDiscoveryCandidate>();

  clear(): void {
    this.bleByPeripheral.clear();
    this.lanByEndpoint.clear();
  }

  upsertBle(candidate: BleDiscoveryCandidate): DiscoveredDevice[] {
    this.bleByPeripheral.set(candidate.peripheralId, candidate);
    return this.resolveAll();
  }

  upsertLan(candidate: LanDiscoveryCandidate): DiscoveredDevice[] {
    const endpointKey = `${candidate.ip}:${candidate.port}`;
    this.lanByEndpoint.set(endpointKey, candidate);
    return this.resolveAll();
  }

  resolveAll(): DiscoveredDevice[] {
    const unified = new Map<string, DiscoveredDevice>();

    for (const ble of this.bleByPeripheral.values()) {
      const verifiedId = normalizeVerifiedId(ble.verifiedDeviceId);
      const key = verifiedId ? `id:${verifiedId}` : `ble:${ble.peripheralId}`;
      const existing = unified.get(key);

      if (!existing) {
        unified.set(key, {
          key,
          verifiedDeviceId: verifiedId,
          identityVerified: verifiedId !== null,
          displayName: ble.advertisedName?.trim() || verifiedId || ble.peripheralId,
          model: ble.model,
          firmwareVersion: ble.firmwareVersion,
          sources: { ble: true, lan: false },
          ble,
          lan: null,
          lastSeenAt: ble.seenAt,
        });
      } else {
        unified.set(key, mergeBleIntoDevice(existing, ble));
      }
    }

    for (const lan of this.lanByEndpoint.values()) {
      const verifiedId = normalizeVerifiedId(lan.verifiedDeviceId);
      const key = verifiedId ? `id:${verifiedId}` : `lan:${lan.ip}:${lan.port}`;
      const existing = unified.get(key);

      if (!existing) {
        unified.set(key, {
          key,
          verifiedDeviceId: verifiedId,
          identityVerified: verifiedId !== null,
          displayName:
            lan.deviceName?.trim() || lan.hostname?.trim() || verifiedId || `${lan.ip}:${lan.port}`,
          model: lan.model,
          firmwareVersion: lan.firmwareVersion,
          sources: { ble: false, lan: true },
          ble: null,
          lan,
          lastSeenAt: lan.seenAt,
        });
      } else {
        unified.set(key, mergeLanIntoDevice(existing, lan));
      }
    }

    return Array.from(unified.values()).sort((a, b) => b.lastSeenAt - a.lastSeenAt);
  }
}

function normalizeVerifiedId(id: string | null | undefined): string | null {
  if (!id) return null;
  const trimmed = id.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function mergeBleIntoDevice(
  existing: DiscoveredDevice,
  ble: BleDiscoveryCandidate,
): DiscoveredDevice {
  return {
    ...existing,
    displayName:
      ble.advertisedName?.trim() || existing.displayName,
    model: existing.model ?? ble.model,
    firmwareVersion: existing.firmwareVersion ?? ble.firmwareVersion,
    sources: { ...existing.sources, ble: true },
    ble,
    lastSeenAt: Math.max(existing.lastSeenAt, ble.seenAt),
  };
}

function mergeLanIntoDevice(
  existing: DiscoveredDevice,
  lan: LanDiscoveryCandidate,
): DiscoveredDevice {
  return {
    ...existing,
    displayName:
      lan.deviceName?.trim() || existing.displayName || lan.hostname?.trim() || `${lan.ip}:${lan.port}`,
    model: lan.model ?? existing.model,
    firmwareVersion: lan.firmwareVersion ?? existing.firmwareVersion,
    sources: { ...existing.sources, lan: true },
    lan,
    lastSeenAt: Math.max(existing.lastSeenAt, lan.seenAt),
  };
}
