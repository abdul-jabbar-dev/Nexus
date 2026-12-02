/**
 * DeviceRepository — single source of truth for multi-device state,
 * persistent registry (AsyncStorage), secure credentials (Keychain),
 * unified discovery, and per-device ConnectionManager orchestration.
 *
 * Secrets (deviceToken, signingKey) are NEVER stored in Zustand or AsyncStorage.
 */
import { create } from 'zustand';
import { ConnectionManager, ConnectionManagerPool } from '../connectivity/ConnectionManager';
import { DiscoveryManager, DiscoverySnapshot } from '../connectivity/DiscoveryManager';
import { getDeviceCredentials, removeDeviceCredentials } from './CredentialStorage';
import {
  loadDeviceRegistry,
  saveDeviceRegistry,
  saveSelectedDeviceId,
} from './DeviceStorage';
import { EventEnvelope, isOk } from '../protocol/envelope';
import { isBleContractVerified, isLanContractVerified } from '../protocol/firmwareContract';
import { CachedDeviceConfiguration, ExpressionName } from '../types/configuration';
import { DeviceConnectionSnapshot } from '../types/connection';
import { DiscoveredDevice, SavedDeviceRecord } from '../types/device';
import { requestBlePermissions } from '../utils/permissions';

export type { ExpressionName };

export const connectionPool = new ConnectionManagerPool();
export const discoveryManager = new DiscoveryManager();

interface DeviceRepositoryState {
  hydrated: boolean;
  devices: Record<string, SavedDeviceRecord>;
  connections: Record<string, DeviceConnectionSnapshot>;
  selectedDeviceId: string | null;
  discovery: DiscoverySnapshot;
  permissionBlocked: boolean;
  pendingCommand: boolean;
  lastError: string | null;

  hydrate: () => Promise<void>;
  refreshDiscovery: () => Promise<void>;
  stopDiscovery: () => void;
  connectDiscoveredDevice: (device: DiscoveredDevice) => Promise<void>;
  selectDevice: (deviceId: string) => Promise<void>;
  renameDevice: (deviceId: string, displayName: string) => Promise<void>;
  reconnectDevice: (deviceId: string) => Promise<void>;
  disconnectDevice: (deviceId: string) => Promise<void>;
  forgetDevice: (deviceId: string) => Promise<void>;
  setExpression: (name: ExpressionName) => Promise<void>;
  setPersonality: (id: string) => Promise<void>;
  setGestureMapping: (gesture: string, action: string) => Promise<void>;
  clearError: () => void;
  onAppForeground: () => Promise<void>;
}

const managerUnsubs = new Map<string, () => void>();

function ensureManagerBound(deviceId: string): ConnectionManager {
  const mgr = connectionPool.getOrCreate(deviceId);
  if (!managerUnsubs.has(deviceId)) {
    const unsubSnap = mgr.onSnapshotChange((snap) => {
      useDeviceStore.setState((state) => ({
        connections: { ...state.connections, [deviceId]: snap },
      }));
    });
    const unsubEvt = mgr.onEvent((evt) => {
      applyDeviceEvent(deviceId, evt);
    });
    managerUnsubs.set(deviceId, () => {
      unsubSnap();
      unsubEvt();
    });
  }
  return mgr;
}

function applyDeviceEvent(deviceId: string, evt: EventEnvelope): void {
  const state = useDeviceStore.getState();
  const device = state.devices[deviceId];
  if (!device) return;

  const updatedConfig: CachedDeviceConfiguration = { ...device.cachedConfig };
  switch (evt.event) {
    case 'expression.changed':
      updatedConfig.expression = (evt.p as { name: ExpressionName }).name;
      break;
    case 'battery.changed':
      updatedConfig.batteryPct = (evt.p as { pct: number }).pct;
      break;
    case 'wifi.changed':
      updatedConfig.wifiConnected = (evt.p as { connected: boolean }).connected;
      break;
    default:
      return;
  }
  updatedConfig.syncedAt = Date.now();

  const nextDevices = {
    ...state.devices,
    [deviceId]: { ...device, cachedConfig: updatedConfig, lastSeenAt: Date.now() },
  };
  useDeviceStore.setState({ devices: nextDevices });
  void saveDeviceRegistry(nextDevices);
}

export const useDeviceStore = create<DeviceRepositoryState>((set, get) => ({
  hydrated: false,
  devices: {},
  connections: {},
  selectedDeviceId: null,
  discovery: discoveryManager.getSnapshot(),
  permissionBlocked: false,
  pendingCommand: false,
  lastError: null,

  hydrate: async () => {
    if (get().hydrated) return;
    const { devices, selectedDeviceId } = await loadDeviceRegistry();
    const connections: Record<string, DeviceConnectionSnapshot> = {};

    for (const deviceId of Object.keys(devices)) {
      const mgr = ensureManagerBound(deviceId);
      mgr.setPreferredTransport(devices[deviceId].preferredTransport);
      connections[deviceId] = mgr.getSnapshot();
    }

    set({
      hydrated: true,
      devices,
      connections,
      selectedDeviceId: selectedDeviceId ?? Object.keys(devices)[0] ?? null,
    });
  },

  refreshDiscovery: async () => {
    set({ lastError: null, permissionBlocked: false });
    const perm = await requestBlePermissions();
    if (!perm.granted) {
      set({ permissionBlocked: perm.blockedPermanently });
      discoveryManager.setBlePermissionDenied(
        perm.blockedPermanently
          ? 'Bluetooth permission is permanently denied. Open Settings to allow nearby device access.'
          : 'Bluetooth permission is required to scan for NEXUS devices.',
      );
      return;
    }
    await discoveryManager.refresh();
  },

  stopDiscovery: () => {
    discoveryManager.stop();
  },

  connectDiscoveredDevice: async (candidate) => {
    set({ lastError: null });
    if (candidate.sources.ble && !isBleContractVerified()) {
      const msg =
        'Pairing blocked: ESP32 BLE GATT UUIDs and authentication contract are not yet verified.';
      set({ lastError: msg });
      throw new Error(msg);
    }
    if (!candidate.sources.ble && candidate.sources.lan && !isLanContractVerified()) {
      const msg =
        'Connection blocked: ESP32 LAN HTTP/HMAC contract is not yet verified.';
      set({ lastError: msg });
      throw new Error(msg);
    }
    const msg =
      'Pairing blocked: verified firmware identity and authentication handshake are required before saving a device.';
    set({ lastError: msg });
    throw new Error(msg);
  },

  selectDevice: async (deviceId) => {
    if (!get().devices[deviceId]) return;
    set({ selectedDeviceId: deviceId, lastError: null });
    await saveSelectedDeviceId(deviceId);
  },

  renameDevice: async (deviceId, displayName) => {
    const trimmed = displayName.trim();
    if (!trimmed) {
      set({ lastError: 'Device name cannot be empty.' });
      return;
    }
    const existing = get().devices[deviceId];
    if (!existing) return;

    const nextDevices = {
      ...get().devices,
      [deviceId]: { ...existing, displayName: trimmed },
    };
    set({ devices: nextDevices, lastError: null });
    await saveDeviceRegistry(nextDevices);
  },

  reconnectDevice: async (deviceId) => {
    const device = get().devices[deviceId];
    if (!device) return;
    set({ lastError: null });
    const mgr = ensureManagerBound(deviceId);

    if (device.bleMetadata?.peripheralId) {
      try {
        await mgr.connectBle(device.bleMetadata.peripheralId);
        return;
      } catch (err) {
        set({ lastError: err instanceof Error ? err.message : 'BLE reconnect failed' });
      }
    }

    if (device.lanMetadata?.baseUrl) {
      const creds = await getDeviceCredentials(deviceId);
      if (creds) {
        try {
          await mgr.adoptLan({
            baseUrl: device.lanMetadata.baseUrl,
            deviceToken: creds.deviceToken,
            signingKey: creds.signingKey,
          });
          return;
        } catch (err) {
          set({ lastError: err instanceof Error ? err.message : 'LAN reconnect failed' });
        }
      }
    }

    if (!get().lastError) {
      set({ lastError: 'No saved BLE or LAN endpoint available to reconnect.' });
    }
  },

  disconnectDevice: async (deviceId) => {
    const mgr = connectionPool.get(deviceId);
    if (mgr) {
      await mgr.disconnect();
    }
  },

  forgetDevice: async (deviceId) => {
    managerUnsubs.get(deviceId)?.();
    managerUnsubs.delete(deviceId);
    await connectionPool.remove(deviceId);
    await removeDeviceCredentials(deviceId).catch(() => undefined);

    const nextDevices = { ...get().devices };
    delete nextDevices[deviceId];
    const nextConnections = { ...get().connections };
    delete nextConnections[deviceId];

    const nextSelected =
      get().selectedDeviceId === deviceId ? Object.keys(nextDevices)[0] ?? null : get().selectedDeviceId;

    set({
      devices: nextDevices,
      connections: nextConnections,
      selectedDeviceId: nextSelected,
      lastError: null,
    });
    await saveDeviceRegistry(nextDevices);
    await saveSelectedDeviceId(nextSelected);
  },

  setExpression: async (name) => {
    const deviceId = get().selectedDeviceId;
    if (!deviceId) {
      throw new Error('No active NEXUS device selected.');
    }
    const mgr = ensureManagerBound(deviceId);
    set({ pendingCommand: true, lastError: null });
    try {
      const res = await mgr.sendCommand('expression.set', { name });
      if (!isOk(res)) {
        throw new Error(res.err.msg);
      }
      const existing = get().devices[deviceId];
      if (existing) {
        const nextDevices = {
          ...get().devices,
          [deviceId]: {
            ...existing,
            cachedConfig: {
              ...existing.cachedConfig,
              expression: name,
              syncedAt: Date.now(),
            },
          },
        };
        set({ devices: nextDevices });
        await saveDeviceRegistry(nextDevices);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to update expression';
      set({ lastError: msg });
      throw err;
    } finally {
      set({ pendingCommand: false });
    }
  },

  setPersonality: async (id) => {
    const deviceId = get().selectedDeviceId;
    if (!deviceId) {
      throw new Error('No active NEXUS device selected.');
    }
    const mgr = ensureManagerBound(deviceId);
    set({ pendingCommand: true, lastError: null });
    try {
      const res = await mgr.sendCommand('personality.set', { id });
      if (!isOk(res)) {
        throw new Error(res.err.msg);
      }
      const existing = get().devices[deviceId];
      if (existing) {
        const nextDevices = {
          ...get().devices,
          [deviceId]: {
            ...existing,
            cachedConfig: {
              ...existing.cachedConfig,
              personalityId: id,
              syncedAt: Date.now(),
            },
          },
        };
        set({ devices: nextDevices });
        await saveDeviceRegistry(nextDevices);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to update personality';
      set({ lastError: msg });
      throw err;
    } finally {
      set({ pendingCommand: false });
    }
  },

  setGestureMapping: async (gesture, action) => {
    const deviceId = get().selectedDeviceId;
    if (!deviceId) {
      throw new Error('No active NEXUS device selected.');
    }
    const mgr = ensureManagerBound(deviceId);
    set({ pendingCommand: true, lastError: null });
    try {
      const res = await mgr.sendCommand('gesture.set', { gesture, action });
      if (!isOk(res)) {
        throw new Error(res.err.msg);
      }
      const existing = get().devices[deviceId];
      if (existing) {
        const nextMappings = {
          ...(existing.cachedConfig.gestureMappings ?? {}),
          [gesture]: action,
        };
        const nextDevices = {
          ...get().devices,
          [deviceId]: {
            ...existing,
            cachedConfig: {
              ...existing.cachedConfig,
              gestureMappings: nextMappings,
              syncedAt: Date.now(),
            },
          },
        };
        set({ devices: nextDevices });
        await saveDeviceRegistry(nextDevices);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to update gesture mapping';
      set({ lastError: msg });
      throw err;
    } finally {
      set({ pendingCommand: false });
    }
  },

  clearError: () => set({ lastError: null }),

  onAppForeground: async () => {
    await connectionPool.reconcileAllOnForeground();
  },
}));

discoveryManager.subscribe((discovery) => {
  useDeviceStore.setState({ discovery });
});
