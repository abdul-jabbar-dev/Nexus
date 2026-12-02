/**
 * DeviceRepository — single source of truth for multi-device state,
 * persistent registry (AsyncStorage), secure credentials (Keychain),
 * unified discovery, and per-device ConnectionManager orchestration.
 *
 * Secrets (deviceToken, signingKey) are NEVER stored in Zustand or AsyncStorage.
 */
import { create, type StoreApi, type UseBoundStore } from 'zustand';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { ConnectionManager, ConnectionManagerPool } from '../connectivity/ConnectionManager';
import { DiscoveryManager, DiscoverySnapshot } from '../connectivity/DiscoveryManager';
import {
  DeviceCredentials,
  getDeviceCredentials,
  removeDeviceCredentials,
  saveDeviceCredentials,
} from './CredentialStorage';
import {
  loadDeviceRegistry,
  saveDeviceRegistry,
  saveSelectedDeviceId,
} from './DeviceStorage';
import { CommandName, EventEnvelope, isOk, ResponseEnvelope } from '../protocol/envelope';
import { isBleContractVerified, isLanContractVerified } from '../protocol/firmwareContract';
import { isRecord, parseDeviceInfoPayload } from '../protocol/validators';
import {
  CachedDeviceConfiguration,
  EMPTY_CACHED_CONFIGURATION,
  ExpressionName,
  FacePreset,
  GestureProfile,
  HardwareSettings,
} from '../types/configuration';
import { DeviceConnectionSnapshot } from '../types/connection';
import { DiscoveredDevice, LanDeviceMetadata, SavedDeviceRecord } from '../types/device';
import { PreferredTransport } from '../types/connection';
import { requestBlePermissions } from '../utils/permissions';
import {
  addPhoneNotificationListener,
  formatPhoneNotificationContent,
  PhoneNotification,
  setNativeForwardingEnabled,
} from '../native/PhoneNotificationBridge';

export type { ExpressionName };

export const connectionPool = new ConnectionManagerPool();
export const discoveryManager = new DiscoveryManager();
const PHONE_NOTIFICATIONS_ENABLED_KEY = '@nexus/phone_notifications_enabled_v1';

interface DeviceRepositoryState {
  hydrated: boolean;
  devices: Record<string, SavedDeviceRecord>;
  connections: Record<string, DeviceConnectionSnapshot>;
  selectedDeviceId: string | null;
  discovery: DiscoverySnapshot;
  permissionBlocked: boolean;
  pendingCommand: boolean;
  phoneNotificationsEnabled: boolean;
  lastError: string | null;
  lanSetupHint: string | null;

  hydrate: () => Promise<void>;
  refreshDiscovery: () => Promise<void>;
  stopDiscovery: () => void;
  connectDiscoveredDevice: (device: DiscoveredDevice) => Promise<SavedDeviceRecord>;
  selectDevice: (deviceId: string) => Promise<void>;
  renameDevice: (deviceId: string, displayName: string) => Promise<void>;
  reconnectDevice: (deviceId: string) => Promise<void>;
  disconnectDevice: (deviceId: string) => Promise<void>;
  forgetDevice: (deviceId: string) => Promise<void>;
  setPreferredTransport: (deviceId: string, transport: PreferredTransport) => Promise<void>;
  factoryResetDevice: (deviceId: string) => Promise<void>;
  setExpression: (name: ExpressionName) => Promise<void>;
  setPersonality: (id: string) => Promise<void>;
  setFacePreset: (preset: FacePreset) => Promise<void>;
  sendInstantMessage: (text: string) => Promise<void>;
  updateHardwareSettings: (settings: HardwareSettings) => Promise<void>;
  setGestureProfile: (profile: GestureProfile) => Promise<void>;
  setGestureMapping: (gesture: string, action: string) => Promise<void>;
  saveWifiSettings: (ssid: string, password: string) => Promise<void>;
  controlAudio: (action: 'play_pause' | 'next' | 'previous' | 'volume_up' | 'volume_down') => Promise<void>;
  clearError: () => void;
  setPhoneNotificationsEnabled: (enabled: boolean) => Promise<void>;
  forwardPhoneNotification: (notification: PhoneNotification) => Promise<void>;
  onAppForeground: () => Promise<void>;
}

const managerUnsubs = new Map<string, () => void>();
const liveRefreshes = new Map<string, Promise<void>>();
let registrySaveTimer: ReturnType<typeof setTimeout> | null = null;
let queuedRegistrySnapshot: Record<string, SavedDeviceRecord> | null = null;
let registrySaveWaiters: Array<{
  resolve: () => void;
  reject: (error: unknown) => void;
}> = [];

function saveDeviceRegistryDebounced(
  devices: Record<string, SavedDeviceRecord>,
): Promise<void> {
  queuedRegistrySnapshot = devices;
  if (registrySaveTimer) clearTimeout(registrySaveTimer);
  const result = new Promise<void>((resolve, reject) => {
    registrySaveWaiters.push({ resolve, reject });
  });
  registrySaveTimer = setTimeout(() => {
    registrySaveTimer = null;
    const snapshot = queuedRegistrySnapshot;
    const waiters = registrySaveWaiters;
    queuedRegistrySnapshot = null;
    registrySaveWaiters = [];
    if (!snapshot) {
      waiters.forEach(({ resolve }) => resolve());
      return;
    }
    void saveDeviceRegistry(snapshot).then(
      () => waiters.forEach(({ resolve }) => resolve()),
      (error: unknown) => waiters.forEach(({ reject }) => reject(error)),
    );
  }, 200);
  return result;
}

async function sendDeviceCommand<P>(
  manager: ConnectionManager,
  command: CommandName,
  payload: P,
): Promise<ResponseEnvelope> {
  const response = await manager.sendCommand(command, payload);
  if (response.ok) {
    useDeviceStore.setState({ lastError: null });
    if (command === 'device.info' || command === 'state.get') {
      syncDeviceStateResponse(manager.deviceId, response.p, command === 'device.info');
    }
  }
  return response;
}

function syncDeviceStateResponse(deviceId: string, payload: unknown, isDeviceInfo: boolean): void {
  const state = useDeviceStore.getState();
  const device = state.devices[deviceId];
  if (!device) return;
  const responsePayload = unwrapPayload(payload);
  if (!responsePayload) return;
  const reportedId = firstString(responsePayload.deviceId);
  if (reportedId && reportedId !== deviceId) return;

  const syncedAt = Date.now();
  const cachedConfig = applyLiveStatePayload(device.cachedConfig, payload);
  cachedConfig.syncedAt = syncedAt;
  const updated = { ...device, cachedConfig };
  if (isDeviceInfo && reportedId === deviceId) {
    try {
      const info = parseDeviceInfoPayload(responsePayload);
      updated.deviceName = info.deviceName;
      updated.firmwareVersion = info.firmwareVersion ?? updated.firmwareVersion;
      updated.hardwareVersion = info.hardwareVersion ?? updated.hardwareVersion;
      updated.model = info.model ?? updated.model;
      updated.capabilities = info.capabilities;
      updated.features = info.features;
    } catch {
      // A partial info payload can still contain useful current state.
    }
  }
  const nextDevices = { ...state.devices, [deviceId]: updated };
  useDeviceStore.setState({ devices: nextDevices });
  void saveDeviceRegistryDebounced(nextDevices).catch((error: unknown) => {
    const message = error instanceof Error ? error.message : 'Could not persist device state.';
    useDeviceStore.setState({ lastError: message });
  });
  connectionPool.get(deviceId)?.markSynced(syncedAt);
}

function lanMetadataFromPayload(
  deviceId: string,
  ipValue: unknown,
  portValue: unknown,
): LanDeviceMetadata | null {
  if (
    typeof ipValue !== 'string' ||
    !ipValue.trim() ||
    ipValue.trim() === '0.0.0.0' ||
    typeof portValue !== 'number' ||
    !Number.isInteger(portValue) ||
    portValue < 1 ||
    portValue > 65535
  ) {
    return null;
  }
  const ip = ipValue.trim();
  return {
    ip,
    port: portValue,
    hostname: `${deviceId}.local`,
    baseUrl: `http://${ip}:${portValue}`,
    serviceName: null,
    lastSeenAt: Date.now(),
  };
}

async function syncLanCredentials(deviceId: string, mgr: ConnectionManager): Promise<void> {
  const response = await sendDeviceCommand(mgr, 'lan.credentials', {});
  if (!isOk(response)) throw new Error(response.err.msg);
  if (!isRecord(response.p)) throw new Error('Invalid lan.credentials response payload.');

  const { token, key, ip, port } = response.p;
  if (typeof token !== 'string' || !token || typeof key !== 'string' || !key) {
    throw new Error('Device returned invalid LAN credentials.');
  }

  const credentials: DeviceCredentials = { deviceToken: token, signingKey: key };
  await saveDeviceCredentials(deviceId, credentials);
  const lanMetadata = lanMetadataFromPayload(deviceId, ip, port);
  const state = useDeviceStore.getState();
  const existing = state.devices[deviceId];
  if (!existing) {
    throw new Error(`Cannot save LAN credentials: device ${deviceId} is not registered.`);
  }

  const nextDevices = {
    ...state.devices,
    [deviceId]: { ...existing, lanMetadata },
  };
  useDeviceStore.setState({ devices: nextDevices });
  await saveDeviceRegistry(nextDevices);

  if (lanMetadata?.baseUrl) {
    try {
      await mgr.adoptLan({
        baseUrl: lanMetadata.baseUrl,
        ...credentials,
      });
    } catch (error) {
      useDeviceStore.setState({
        lanSetupHint: 'LAN is not available yet. Check Wi-Fi and try again.',
      });
    }
  } else {
    mgr.clearLanEndpoint();
    useDeviceStore.setState({ lanSetupHint: 'Pair via Save Wi-Fi to enable LAN.' });
  }
}

async function syncWifiStatus(deviceId: string, mgr: ConnectionManager): Promise<void> {
  const response = await sendDeviceCommand(mgr, 'wifi.status', {});
  if (!isOk(response) || !isRecord(response.p)) {
    throw new Error(isOk(response) ? 'Invalid wifi.status response payload.' : response.err.msg);
  }
  const payload = response.p;
  if (typeof payload.wifiConnected !== 'boolean') {
    throw new Error('Invalid wifi.status response: wifiConnected is missing.');
  }

  const state = useDeviceStore.getState();
  const device = state.devices[deviceId];
  if (!device) return;
  const statusMetadata = lanMetadataFromPayload(
    deviceId,
    payload.ip,
    device.lanMetadata?.port ?? 80,
  );
  const lanMetadata =
    statusMetadata ?? (payload.ip === '0.0.0.0' ? null : device.lanMetadata);
  const cachedConfig: CachedDeviceConfiguration = {
    ...device.cachedConfig,
    wifiConnected: payload.wifiConnected,
    wifiSsid: typeof payload.ssid === 'string' ? payload.ssid : null,
    ipAddress:
      typeof payload.ip === 'string'
        ? payload.ip === '0.0.0.0' ? null : payload.ip
        : device.cachedConfig.ipAddress,
    wifiRssi: typeof payload.rssi === 'number' ? payload.rssi : null,
    syncedAt: Date.now(),
  };
  const nextDevices = {
    ...state.devices,
    [deviceId]: { ...device, cachedConfig, lanMetadata },
  };
  useDeviceStore.setState({ devices: nextDevices });
  await saveDeviceRegistry(nextDevices);

  if (statusMetadata && statusMetadata.baseUrl !== device.lanMetadata?.baseUrl) {
    let credentials: DeviceCredentials | null;
    try {
      credentials = await getDeviceCredentials(deviceId);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Could not read saved LAN credentials.';
      useDeviceStore.setState({ lastError: message });
      throw error instanceof Error ? error : new Error(message);
    }
    if (credentials) {
      await mgr.adoptLan({ baseUrl: statusMetadata.baseUrl!, ...credentials });
    }
  } else if (payload.ip === '0.0.0.0') {
    mgr.clearLanEndpoint();
  }
}

function firstString(...values: unknown[]): string | null {
  return values.find((value): value is string => typeof value === 'string' && value.length > 0) ?? null;
}

function firstNumber(...values: unknown[]): number | null {
  return values.find((value): value is number => typeof value === 'number' && Number.isFinite(value)) ?? null;
}

function firstBoolean(...values: unknown[]): boolean | null {
  return values.find((value): value is boolean => typeof value === 'boolean') ?? null;
}

function unwrapPayload(value: unknown): Record<string, unknown> | null {
  if (!isRecord(value)) return null;
  return isRecord(value.p) ? value.p : value;
}

function applyLiveStatePayload(
  config: CachedDeviceConfiguration,
  raw: unknown,
): CachedDeviceConfiguration {
  const payload = unwrapPayload(raw);
  if (!payload) return config;
  const state = isRecord(payload.state) ? payload.state : {};
  const nestedConfig = isRecord(payload.config) ? payload.config : {};
  const values = { ...payload, ...nestedConfig, ...state };
  const wifi = isRecord(values.wifi) ? values.wifi : {};
  const battery = isRecord(values.battery) ? values.battery : {};
  const expression = firstString(values.expression, values.expressionName);
  const personality = firstString(values.personalityId, values.personality);
  const preset = firstString(values.preset, values.facePreset, values.activePreset);
  const batteryPct = firstNumber(values.batteryPct, values.batteryPercent, values.pct, battery.pct);
  const wifiConnected = firstBoolean(values.wifiConnected, wifi.connected, values.connected);
  const wifiSsid = firstString(values.wifiSsid, values.ssid, wifi.ssid);
  const ipAddress = firstString(values.ipAddress, values.ip, wifi.ip, wifi.ipAddress);
  const rssi = firstNumber(values.wifiRssi, values.rssi, wifi.rssi);
  const normalizedExpression = expression?.toLowerCase();
  const validExpressions: ExpressionName[] = [
    'happy', 'calm', 'playful', 'sleepy', 'surprised', 'sad', 'angry', 'thinking', 'love',
  ];
  const normalizedPreset = preset?.toUpperCase();
  const validPresets: FacePreset[] = ['NORMAL', 'CAT', 'TIGER', 'PANDA', 'TIME'];

  return {
    ...config,
    expression:
      normalizedExpression && validExpressions.includes(normalizedExpression as ExpressionName)
        ? (normalizedExpression as ExpressionName)
        : config.expression,
    personalityId: personality ?? config.personalityId,
    facePreset:
      normalizedPreset && validPresets.includes(normalizedPreset as FacePreset)
        ? (normalizedPreset as FacePreset)
        : config.facePreset,
    batteryPct: batteryPct ?? config.batteryPct,
    wifiConnected: wifiConnected ?? config.wifiConnected,
    wifiSsid:
      wifiConnected === false && !wifiSsid
        ? null
        : wifiSsid ?? config.wifiSsid,
    ipAddress:
      wifiConnected === false
        ? null
        : ipAddress === '0.0.0.0' ? null : ipAddress ?? config.ipAddress,
    wifiRssi: rssi ?? config.wifiRssi,
  };
}

async function refreshLiveDeviceState(deviceId: string, mgr: ConnectionManager): Promise<void> {
  const pending = liveRefreshes.get(deviceId);
  if (pending) return pending;
  const refresh = performLiveDeviceStateRefresh(deviceId, mgr);
  liveRefreshes.set(deviceId, refresh);
  try {
    await refresh;
  } finally {
    if (liveRefreshes.get(deviceId) === refresh) liveRefreshes.delete(deviceId);
  }
}

async function performLiveDeviceStateRefresh(deviceId: string, mgr: ConnectionManager): Promise<void> {
  const initial = useDeviceStore.getState().devices[deviceId];
  if (!initial) return;
  const snapshot = mgr.getSnapshot();
  if (snapshot.bleState !== 'connected' && snapshot.lanState !== 'connected') return;

  let statePayload: unknown = null;
  try {
    const stateResponse = await sendDeviceCommand(mgr, 'state.get', {});
    if (isOk(stateResponse)) statePayload = stateResponse.p;
  } catch {
    // Older firmware may not implement state.get; device.info remains the fallback.
  }

  let infoPayload: unknown = null;
  try {
    const infoResponse = await sendDeviceCommand(mgr, 'device.info', {});
    if (isOk(infoResponse)) infoPayload = infoResponse.p;
  } catch {
    // Keep the existing cached values when the device is temporarily unreachable.
  }

  let supplementary: Record<string, unknown> = {};
  const currentSnapshot = mgr.getSnapshot();
  if (currentSnapshot.bleState === 'connected') {
    const currentConfig = useDeviceStore.getState().devices[deviceId]?.cachedConfig ?? initial.cachedConfig;
    const requests: Promise<void>[] = [];
    if (useDeviceStore.getState().devices[deviceId]?.capabilities.wifi !== false) {
      requests.push(
        mgr.sendCommand('wifi.status', {}).then((response) => {
          if (isOk(response) && isRecord(response.p)) supplementary = { ...supplementary, ...response.p };
        }).catch(() => undefined),
      );
    }
    if (
      useDeviceStore.getState().devices[deviceId]?.capabilities.battery === true ||
      currentConfig.batteryPct === null
    ) {
      requests.push(
        mgr.sendCommand('battery.get', {}).then((response) => {
          if (isOk(response) && isRecord(response.p)) supplementary = { ...supplementary, ...response.p };
        }).catch(() => undefined),
      );
    }
    await Promise.all(requests);
  }

  const latestState = unwrapPayload(statePayload);
  const latestInfo = unwrapPayload(infoPayload);
  const reportedId = firstString(latestInfo?.deviceId, latestState?.deviceId);
  if (reportedId && reportedId !== deviceId) return;

  const latest = useDeviceStore.getState();
  const device = latest.devices[deviceId];
  if (!device) return;
  const timestamp = Date.now();
  let cachedConfig = applyLiveStatePayload(device.cachedConfig, infoPayload);
  cachedConfig = applyLiveStatePayload(cachedConfig, statePayload);
  cachedConfig = applyLiveStatePayload(cachedConfig, supplementary);
  cachedConfig.syncedAt = timestamp;

  let firmwareVersion = device.firmwareVersion;
  let hardwareVersion = device.hardwareVersion;
  let model = device.model;
  let capabilities = device.capabilities;
  let features = device.features;
  if (latestInfo && firstString(latestInfo.firmwareVersion)) {
    firmwareVersion = firstString(latestInfo.firmwareVersion);
  }
  if (latestInfo && firstString(latestInfo.model)) model = firstString(latestInfo.model);
  if (latestInfo && firstString(latestInfo.deviceId) === deviceId) {
    try {
      const parsed = parseDeviceInfoPayload(latestInfo);
      capabilities = parsed.capabilities;
      features = parsed.features;
      firmwareVersion = parsed.firmwareVersion ?? firmwareVersion;
      hardwareVersion = parsed.hardwareVersion ?? hardwareVersion;
      model = parsed.model ?? model;
    } catch {
      // Partial device.info payloads may only contain live state.
    }
  }
  const ipAddress = cachedConfig.ipAddress;
  const lanMetadata =
    ipAddress && ipAddress !== '0.0.0.0'
      ? {
          ...device.lanMetadata,
          ip: ipAddress,
          port: device.lanMetadata?.port ?? 80,
          hostname: device.lanMetadata?.hostname ?? `${deviceId}.local`,
          baseUrl: `http://${ipAddress}:${device.lanMetadata?.port ?? 80}`,
          serviceName: device.lanMetadata?.serviceName ?? null,
          lastSeenAt: timestamp,
        }
      : cachedConfig.wifiConnected === false
        ? null
        : device.lanMetadata;
  const nextDevices = {
    ...latest.devices,
    [deviceId]: {
      ...device,
      cachedConfig,
      firmwareVersion,
      hardwareVersion,
      model,
      capabilities,
      features,
      lanMetadata,
      lastSeenAt: timestamp,
    },
  };
  useDeviceStore.setState({ devices: nextDevices });
  void saveDeviceRegistryDebounced(nextDevices).catch((error: unknown) => {
    const message = error instanceof Error ? error.message : 'Could not persist live device state.';
    useDeviceStore.setState({ lastError: message });
  });
}

function ensureManagerBound(deviceId: string): ConnectionManager {
  const mgr = connectionPool.getOrCreate(deviceId);
  if (!managerUnsubs.has(deviceId)) {
    let previousSnapshot = mgr.getSnapshot();
    const unsubSnap = mgr.onSnapshotChange((snap) => {
      useDeviceStore.setState((state) => ({
        connections: { ...state.connections, [deviceId]: snap },
      }));
      const newlyConnected =
        (snap.bleState === 'connected' && previousSnapshot.bleState !== 'connected') ||
        (snap.lanState === 'connected' && previousSnapshot.lanState !== 'connected');
      if (newlyConnected) {
        void refreshLiveDeviceState(deviceId, mgr).catch(() => undefined);
      }
      if (snap.bleState === 'connected' && previousSnapshot.bleState !== 'connected') {
        void mgr.refreshBleRssi().catch(() => undefined);
      }
      previousSnapshot = snap;
    });
    const unsubEvt = mgr.onEvent((evt) => {
      applyDeviceEvent(deviceId, evt);
    });
    const unsubBleReconnect = mgr.onBleReconnected(() => {
      if (!useDeviceStore.getState().devices[deviceId]) return;
      void syncLanCredentials(deviceId, mgr).catch(() => {
        useDeviceStore.setState({ lanSetupHint: 'Pair via Save Wi-Fi to enable LAN.' });
      });
    });
    managerUnsubs.set(deviceId, () => {
      unsubSnap();
      unsubEvt();
      unsubBleReconnect();
    });
  }
  return mgr;
}

function applyDeviceEvent(deviceId: string, evt: EventEnvelope): void {
  const state = useDeviceStore.getState();
  const device = state.devices[deviceId];
  if (!device) return;

  const updatedConfig: CachedDeviceConfiguration = { ...device.cachedConfig };
  const payload = isRecord(evt.p) ? evt.p : {};
  let handled = true;
  switch (evt.event) {
    case 'expression.changed':
      {
        const name = firstString(payload.name, payload.expression);
        const normalized = name?.toLowerCase();
        const valid: ExpressionName[] = [
          'happy', 'calm', 'playful', 'sleepy', 'surprised', 'sad', 'angry', 'thinking', 'love',
        ];
        if (normalized && valid.includes(normalized as ExpressionName)) {
          updatedConfig.expression = normalized as ExpressionName;
        }
      }
      break;
    case 'personality.changed':
      updatedConfig.personalityId = firstString(payload.personalityId, payload.personality, payload.id)
        ?? updatedConfig.personalityId;
      break;
    case 'preset.changed': {
      const preset = firstString(payload.preset, payload.facePreset, payload.name)?.toUpperCase();
      const valid: FacePreset[] = ['NORMAL', 'CAT', 'TIGER', 'PANDA', 'TIME'];
      if (preset && valid.includes(preset as FacePreset)) updatedConfig.facePreset = preset as FacePreset;
      break;
    }
    case 'battery.changed':
      updatedConfig.batteryPct = firstNumber(payload.pct, payload.batteryPct, payload.percent)
        ?? updatedConfig.batteryPct;
      break;
    case 'wifi.changed':
      updatedConfig.wifiConnected =
        firstBoolean(payload.wifiConnected, payload.connected) ?? updatedConfig.wifiConnected;
      updatedConfig.wifiSsid =
        firstString(payload.ssid, payload.wifiSsid) ??
        (updatedConfig.wifiConnected === false ? null : updatedConfig.wifiSsid);
      const eventIp = firstString(payload.ipAddress, payload.ip);
      updatedConfig.ipAddress =
        eventIp === '0.0.0.0'
          ? null
          : eventIp ?? (updatedConfig.wifiConnected === false ? null : updatedConfig.ipAddress);
      break;
    case 'touch':
    case 'gesture': {
      updatedConfig.lastTouch = {
        sensor: typeof payload.sensor === 'string' ? payload.sensor : null,
        gesture: evt.event === 'gesture'
          ? firstString(payload.gesture, payload.name, payload.type) ?? 'Gesture'
          :
          typeof payload.gesture === 'string'
            ? payload.gesture
            : typeof payload.type === 'string'
              ? payload.type
              : null,
        receivedAt: Date.now(),
      };
      break;
    }
    default: {
      const _unhandled: never = evt.event;
      void _unhandled;
      handled = false;
    }
  }
  if (!handled) return;
  updatedConfig.syncedAt = Date.now();

  const nextDevices = {
    ...state.devices,
    [deviceId]: { ...device, cachedConfig: updatedConfig, lastSeenAt: Date.now() },
  };
  const syncedAt = updatedConfig.syncedAt;
  connectionPool.get(deviceId)?.markSynced(syncedAt ?? Date.now());
  useDeviceStore.setState({ devices: nextDevices });
  void saveDeviceRegistryDebounced(nextDevices).catch((error: unknown) => {
    const message = error instanceof Error ? error.message : 'Could not persist device event.';
    useDeviceStore.setState({ lastError: message });
  });
}

export const useDeviceStore: UseBoundStore<StoreApi<DeviceRepositoryState>> =
  create<DeviceRepositoryState>((set, get) => ({
  hydrated: false,
  devices: {},
  connections: {},
  selectedDeviceId: null,
  discovery: discoveryManager.getSnapshot(),
  permissionBlocked: false,
  pendingCommand: false,
  phoneNotificationsEnabled: false,
  lastError: null,
  lanSetupHint: null,

  hydrate: async () => {
    if (get().hydrated) return;
    const [{ devices, selectedDeviceId }, phoneNotificationsEnabled] = await Promise.all([
      loadDeviceRegistry(),
      AsyncStorage.getItem(PHONE_NOTIFICATIONS_ENABLED_KEY),
    ]);
    if (Object.keys(devices).length > 0) {
      await saveDeviceRegistry(devices);
    }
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
      phoneNotificationsEnabled: phoneNotificationsEnabled === 'true',
    });
    await setNativeForwardingEnabled(phoneNotificationsEnabled === 'true');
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

    if (candidate.sources.ble) {
      if (!isBleContractVerified()) {
        const msg =
          'Pairing blocked: ESP32 BLE GATT UUIDs and authentication contract are not yet verified.';
        set({ lastError: msg });
        throw new Error(msg);
      }

      const peripheralId = candidate.ble?.peripheralId;
      if (!peripheralId) {
        const msg = 'Missing BLE peripheral ID for selected device.';
        set({ lastError: msg });
        throw new Error(msg);
      }

      discoveryManager.stop();
      const tempMgr = new ConnectionManager(`pending:${peripheralId}`);

      try {
        await tempMgr.connectBle(peripheralId);

        const rawInfo = await tempMgr.readBleDeviceInfo();

        const info = parseDeviceInfoPayload(rawInfo);
        const now = Date.now();
        const existing = get().devices[info.deviceId];

        const record: SavedDeviceRecord = {
          deviceId: info.deviceId,
          deviceName: info.deviceName,
          displayName: existing?.displayName ?? info.deviceName,
          model: info.model ?? existing?.model ?? null,
          firmwareVersion: info.firmwareVersion ?? existing?.firmwareVersion ?? null,
          hardwareVersion: info.hardwareVersion ?? existing?.hardwareVersion ?? null,
          pairedAt: existing?.pairedAt ?? now,
          lastConnectedAt: now,
          lastSeenAt: now,
          saved: true,
          preferredTransport: existing?.preferredTransport ?? 'auto',
          bleMetadata: {
            peripheralId,
            advertisedName: candidate.ble?.advertisedName ?? info.deviceName,
            rssi: candidate.ble?.rssi ?? null,
            lastSeenAt: now,
          },
          lanMetadata: existing?.lanMetadata ?? null,
          capabilities: info.capabilities,
          features: info.features,
          cachedConfig: existing?.cachedConfig ?? {
            ...EMPTY_CACHED_CONFIGURATION,
            syncedAt: now,
          },
        };

        managerUnsubs.get(info.deviceId)?.();
        managerUnsubs.delete(info.deviceId);
        await connectionPool.register(info.deviceId, tempMgr);
        ensureManagerBound(info.deviceId);

        const nextDevices = {
          ...get().devices,
          [info.deviceId]: record,
        };

        set({
          devices: nextDevices,
          connections: {
            ...get().connections,
            [info.deviceId]: tempMgr.getSnapshot(),
          },
          selectedDeviceId: info.deviceId,
          lastError: null,
        });

        await saveDeviceRegistry(nextDevices);
        await saveSelectedDeviceId(info.deviceId);
        try {
          await syncLanCredentials(info.deviceId, tempMgr);
        } catch {
          useDeviceStore.setState({ lanSetupHint: 'Pair via Save Wi-Fi to enable LAN.' });
        }
        await refreshLiveDeviceState(info.deviceId, tempMgr).catch(() => undefined);
        await tempMgr.refreshBleRssi().catch(() => undefined);
        return useDeviceStore.getState().devices[info.deviceId] ?? record;
      } catch (err) {
        await tempMgr.dispose().catch(() => undefined);
        const msg = err instanceof Error ? err.message : 'Failed to connect and verify NEXUS device.';
        set({ lastError: msg });
        throw err instanceof Error ? err : new Error(msg);
      }
    }

    if (candidate.sources.lan && candidate.lan && candidate.verifiedDeviceId) {
      const deviceId = candidate.verifiedDeviceId;
      const existing = get().devices[deviceId];
      if (!existing) {
        const msg = 'Connect this NEXUS over BLE first to securely retrieve its LAN credentials.';
        set({ lastError: msg });
        throw new Error(msg);
      }

      let credentials: DeviceCredentials | null;
      try {
        credentials = await getDeviceCredentials(deviceId);
      } catch (error) {
        const message =
          error instanceof Error ? error.message : 'Could not read saved LAN credentials.';
        set({ lastError: message });
        throw error instanceof Error ? error : new Error(message);
      }
      if (!credentials) {
        const msg = 'Saved LAN credentials are missing. Reconnect over BLE to retrieve them.';
        set({ lastError: msg });
        throw new Error(msg);
      }

      const lanMetadata: LanDeviceMetadata = {
        ip: candidate.lan.ip,
        port: candidate.lan.port,
        hostname: candidate.lan.hostname,
        baseUrl: `http://${candidate.lan.ip}:${candidate.lan.port}`,
        serviceName: candidate.lan.serviceName,
        lastSeenAt: candidate.lan.seenAt,
      };
      const nextDevices = {
        ...get().devices,
        [deviceId]: { ...existing, lanMetadata, lastSeenAt: Date.now() },
      };
      const mgr = ensureManagerBound(deviceId);
      set({
        devices: nextDevices,
        selectedDeviceId: deviceId,
        lastError: null,
        connections: { ...get().connections, [deviceId]: mgr.getSnapshot() },
      });
      await saveDeviceRegistry(nextDevices);
      try {
        await mgr.adoptLan({ baseUrl: lanMetadata.baseUrl!, ...credentials });
      } catch (error) {
        const message = error instanceof Error ? error.message : 'LAN connection failed.';
        set({ lastError: message });
        throw error;
      }
      await refreshLiveDeviceState(deviceId, mgr).catch(() => undefined);
      await saveSelectedDeviceId(deviceId);
      return nextDevices[deviceId];
    }

    if (candidate.sources.lan && !isLanContractVerified()) {
      const msg = 'Connection blocked: ESP32 LAN HTTP/HMAC contract is not verified.';
      set({ lastError: msg });
      throw new Error(msg);
    }

    const msg = 'No supported transport available for the selected device.';
    set({ lastError: msg });
    throw new Error(msg);
  },

  selectDevice: async (deviceId) => {
    if (!get().devices[deviceId]) return;
    try {
      await saveSelectedDeviceId(deviceId);
      set({ selectedDeviceId: deviceId, lastError: null });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Could not select this device.';
      set({ lastError: message });
      throw error instanceof Error ? error : new Error(message);
    }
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

  setPreferredTransport: async (deviceId, transport) => {
    const existing = get().devices[deviceId];
    if (!existing) return;
    const nextDevices = {
      ...get().devices,
      [deviceId]: { ...existing, preferredTransport: transport },
    };
    ensureManagerBound(deviceId).setPreferredTransport(transport);
    set({ devices: nextDevices, lastError: null });
    await saveDeviceRegistry(nextDevices);
  },

  factoryResetDevice: async (deviceId) => {
    const mgr = ensureManagerBound(deviceId);
    set({ pendingCommand: true, lastError: null });
    try {
      const response = await sendDeviceCommand(mgr, 'system.factory_reset', {});
      if (!isOk(response)) throw new Error(response.err.msg);
      await get().forgetDevice(deviceId);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Factory reset failed.';
      set({ lastError: message });
      throw error instanceof Error ? error : new Error(message);
    } finally {
      set({ pendingCommand: false });
    }
  },

  reconnectDevice: async (deviceId) => {
    const device = get().devices[deviceId];
    if (!device) return;
    set({ lastError: null });
    const mgr = ensureManagerBound(deviceId);
    const attempts: Promise<void>[] = [];
    let lanCredentials: DeviceCredentials | null = null;
    let credentialsError: string | null = null;
    if (device.lanMetadata?.baseUrl) {
      try {
        lanCredentials = await getDeviceCredentials(deviceId);
      } catch (err) {
        credentialsError = 'Could not read saved LAN credentials.';
        set({ lanSetupHint: 'Pair via Save Wi-Fi to enable LAN.' });
      }
    }

    if (device.bleMetadata?.peripheralId) {
      attempts.push(mgr.connectBle(device.bleMetadata.peripheralId));
    }

    if (device.lanMetadata?.baseUrl && lanCredentials) {
      attempts.push(
        mgr.adoptLan({
          baseUrl: device.lanMetadata.baseUrl,
          deviceToken: lanCredentials.deviceToken,
          signingKey: lanCredentials.signingKey,
        }),
      );
    }

    if (attempts.length === 0) {
      set({
        lastError: credentialsError ?? 'No saved BLE or LAN endpoint available to reconnect.',
      });
      return;
    }

    const results = await Promise.allSettled(attempts);
    const snapshot = mgr.getSnapshot();
    if (snapshot.bleState === 'connected' && device.bleMetadata?.peripheralId) {
      try {
        await syncLanCredentials(deviceId, mgr);
      } catch {
        set({ lanSetupHint: 'Pair via Save Wi-Fi to enable LAN.' });
      }
    }
    if (mgr.getSnapshot().bleState === 'connected' || mgr.getSnapshot().lanState === 'connected') {
      if (credentialsError) set({ lanSetupHint: 'Pair via Save Wi-Fi to enable LAN.' });
      await refreshLiveDeviceState(deviceId, mgr).catch(() => undefined);
      if (mgr.getSnapshot().bleState === 'connected') {
        await mgr.refreshBleRssi().catch(() => undefined);
      }
      return;
    }

    const errors = results
      .filter((result): result is PromiseRejectedResult => result.status === 'rejected')
      .map((result) =>
        result.reason instanceof Error ? result.reason.message : 'Reconnect failed',
      );
    if (errors.length > 0) {
      set({ lastError: [credentialsError, ...errors].filter(Boolean).join('; ') });
    } else {
      set({
        lastError: credentialsError ?? 'No saved BLE or LAN endpoint available to reconnect.',
      });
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
    discoveryManager.stop();
    discoveryManager.reset();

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
    const cleanupResults = await Promise.allSettled([
      removeDeviceCredentials(deviceId),
      saveDeviceRegistry(nextDevices),
      saveSelectedDeviceId(nextSelected),
    ]);
    const cleanupErrors = cleanupResults
      .filter((result): result is PromiseRejectedResult => result.status === 'rejected')
      .map((result) =>
        result.reason instanceof Error ? result.reason.message : 'Device data cleanup failed.',
      );
    if (cleanupErrors.length > 0) {
      const message = `Device was disconnected, but cleanup was incomplete: ${cleanupErrors.join('; ')}`;
      set({ lastError: message });
      throw new Error(message);
    }
  },

  setExpression: async (name) => {
    const deviceId = get().selectedDeviceId;
    if (!deviceId) {
      throw new Error('No active NEXUS device selected.');
    }
    const existing = get().devices[deviceId];
    const prevConfig = existing?.cachedConfig;
    const mgr = ensureManagerBound(deviceId);

    if (existing) {
      set({
        devices: {
          ...get().devices,
          [deviceId]: {
            ...existing,
            cachedConfig: { ...existing.cachedConfig, expression: name },
          },
        },
        pendingCommand: true,
        lastError: null,
      });
    } else {
      set({ pendingCommand: true, lastError: null });
    }

    try {
      const res = await sendDeviceCommand(mgr, 'expression.set', {
        expression: name.toUpperCase(),
      });
      if (!isOk(res)) {
        throw new Error(res.err.msg);
      }
      const current = get().devices[deviceId];
      if (current) {
        const nextDevices = {
          ...get().devices,
          [deviceId]: {
            ...current,
            cachedConfig: { ...current.cachedConfig, expression: name, syncedAt: Date.now() },
          },
        };
        set({ devices: nextDevices });
        await saveDeviceRegistry(nextDevices);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to update expression';
      const current = get().devices[deviceId];
      if (current && prevConfig) {
        set({
          devices: { ...get().devices, [deviceId]: { ...current, cachedConfig: prevConfig } },
          lastError: msg,
        });
      } else {
        set({ lastError: msg });
      }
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
    const normalized = id.toUpperCase();
    const existing = get().devices[deviceId];
    const prevConfig = existing?.cachedConfig;
    const mgr = ensureManagerBound(deviceId);

    if (existing) {
      set({
        devices: {
          ...get().devices,
          [deviceId]: {
            ...existing,
            cachedConfig: { ...existing.cachedConfig, personalityId: normalized },
          },
        },
        pendingCommand: true,
        lastError: null,
      });
    } else {
      set({ pendingCommand: true, lastError: null });
    }

    try {
      const res = await sendDeviceCommand(mgr, 'personality.set', {
        personality: normalized,
      });
      if (!isOk(res)) {
        throw new Error(res.err.msg);
      }
      const current = get().devices[deviceId];
      if (current) {
        const nextDevices = {
          ...get().devices,
          [deviceId]: {
            ...current,
            cachedConfig: {
              ...current.cachedConfig,
              personalityId: normalized,
              syncedAt: Date.now(),
            },
          },
        };
        set({ devices: nextDevices });
        await saveDeviceRegistry(nextDevices);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to update personality';
      const current = get().devices[deviceId];
      if (current && prevConfig) {
        set({
          devices: { ...get().devices, [deviceId]: { ...current, cachedConfig: prevConfig } },
          lastError: msg,
        });
      } else {
        set({ lastError: msg });
      }
      throw err;
    } finally {
      set({ pendingCommand: false });
    }
  },

  setFacePreset: async (preset) => {
    const deviceId = get().selectedDeviceId;
    if (!deviceId) {
      throw new Error('No active NEXUS device selected.');
    }
    const normalized = preset.toUpperCase() as FacePreset;
    const existing = get().devices[deviceId];
    const prevConfig = existing?.cachedConfig;
    const mgr = ensureManagerBound(deviceId);

    if (existing) {
      set({
        devices: {
          ...get().devices,
          [deviceId]: {
            ...existing,
            cachedConfig: { ...existing.cachedConfig, facePreset: normalized },
          },
        },
        pendingCommand: true,
        lastError: null,
      });
    } else {
      set({ pendingCommand: true, lastError: null });
    }

    try {
      const res = await sendDeviceCommand(mgr, 'preset.set', { preset: normalized });
      if (!isOk(res)) {
        throw new Error(res.err.msg);
      }
      const current = get().devices[deviceId];
      if (current) {
        const nextDevices = {
          ...get().devices,
          [deviceId]: {
            ...current,
            cachedConfig: { ...current.cachedConfig, facePreset: normalized, syncedAt: Date.now() },
          },
        };
        set({ devices: nextDevices });
        await saveDeviceRegistry(nextDevices);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to update face preset';
      const current = get().devices[deviceId];
      if (current && prevConfig) {
        set({
          devices: { ...get().devices, [deviceId]: { ...current, cachedConfig: prevConfig } },
          lastError: msg,
        });
      } else {
        set({ lastError: msg });
      }
      throw err;
    } finally {
      set({ pendingCommand: false });
    }
  },

  sendInstantMessage: async (text) => {
    const deviceId = get().selectedDeviceId;
    if (!deviceId) {
      throw new Error('No active NEXUS device selected.');
    }
    const trimmed = text.trim().slice(0, 64);
    if (!trimmed) {
      const msg = 'Message cannot be empty.';
      set({ lastError: msg });
      throw new Error(msg);
    }
    const mgr = ensureManagerBound(deviceId);
    set({ pendingCommand: true, lastError: null });
    try {
      const res = await sendDeviceCommand(mgr, 'message.send', { text: trimmed });
      if (!isOk(res)) {
        throw new Error(res.err.msg);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to send message';
      set({ lastError: msg });
      throw err;
    } finally {
      set({ pendingCommand: false });
    }
  },

  updateHardwareSettings: async (settings) => {
    const deviceId = get().selectedDeviceId;
    if (!deviceId) {
      throw new Error('No active NEXUS device selected.');
    }
    const existing = get().devices[deviceId];
    const prevConfig = existing?.cachedConfig;
    const mgr = ensureManagerBound(deviceId);

    if (existing) {
      set({
        devices: {
          ...get().devices,
          [deviceId]: {
            ...existing,
            cachedConfig: {
              ...existing.cachedConfig,
              ...(settings.awake !== undefined ? { awake: settings.awake } : {}),
              ...(settings.brightness !== undefined ? { brightness: settings.brightness } : {}),
              ...(settings.nightMode !== undefined ? { nightMode: settings.nightMode } : {}),
              ...(settings.autoPanelRotate !== undefined
                ? { autoPanelRotate: settings.autoPanelRotate }
                : {}),
            },
          },
        },
        pendingCommand: true,
        lastError: null,
      });
    } else {
      set({ pendingCommand: true, lastError: null });
    }

    try {
      const res = await sendDeviceCommand(mgr, 'settings.set', settings);
      if (!isOk(res)) {
        throw new Error(res.err.msg);
      }
      const current = get().devices[deviceId];
      if (current) {
        const nextDevices = {
          ...get().devices,
          [deviceId]: {
            ...current,
            cachedConfig: { ...current.cachedConfig, syncedAt: Date.now() },
          },
        };
        set({ devices: nextDevices });
        await saveDeviceRegistry(nextDevices);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to update hardware settings';
      const current = get().devices[deviceId];
      if (current && prevConfig) {
        set({
          devices: { ...get().devices, [deviceId]: { ...current, cachedConfig: prevConfig } },
          lastError: msg,
        });
      } else {
        set({ lastError: msg });
      }
      throw err;
    } finally {
      set({ pendingCommand: false });
    }
  },

  setGestureProfile: async (profile) => {
    const deviceId = get().selectedDeviceId;
    if (!deviceId) {
      throw new Error('No active NEXUS device selected.');
    }
    const existing = get().devices[deviceId];
    const prevConfig = existing?.cachedConfig;
    const mgr = ensureManagerBound(deviceId);

    if (existing) {
      set({
        devices: {
          ...get().devices,
          [deviceId]: {
            ...existing,
            cachedConfig: { ...existing.cachedConfig, gestureProfile: profile },
          },
        },
        pendingCommand: true,
        lastError: null,
      });
    } else {
      set({ pendingCommand: true, lastError: null });
    }

    try {
      const res = await sendDeviceCommand(mgr, 'gesture.set', { profile });
      if (!isOk(res)) {
        throw new Error(res.err.msg);
      }
      const current = get().devices[deviceId];
      if (current) {
        const nextDevices = {
          ...get().devices,
          [deviceId]: {
            ...current,
            cachedConfig: { ...current.cachedConfig, gestureProfile: profile, syncedAt: Date.now() },
          },
        };
        set({ devices: nextDevices });
        await saveDeviceRegistry(nextDevices);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to update gesture profile';
      const current = get().devices[deviceId];
      if (current && prevConfig) {
        set({
          devices: { ...get().devices, [deviceId]: { ...current, cachedConfig: prevConfig } },
          lastError: msg,
        });
      } else {
        set({ lastError: msg });
      }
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
      const res = await sendDeviceCommand(mgr, 'gesture.set', { gesture, action });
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

  saveWifiSettings: async (ssid, password) => {
    const deviceId = get().selectedDeviceId;
    if (!deviceId) throw new Error('No active NEXUS device selected.');
    const normalizedSsid = ssid.trim();
    if (!normalizedSsid) {
      const message = 'Wi-Fi network name cannot be empty.';
      set({ lastError: message });
      throw new Error(message);
    }
    if (normalizedSsid.length > 32 || password.length > 64) {
      const message = 'Wi-Fi network name or password is too long.';
      set({ lastError: message });
      throw new Error(message);
    }

    const mgr = ensureManagerBound(deviceId);
    set({ pendingCommand: true, lastError: null });
    try {
      const response = await sendDeviceCommand(mgr, 'wifi.set', {
        ssid: normalizedSsid,
        password,
      });
      if (!isOk(response)) throw new Error(response.err.msg);

      set({ lanSetupHint: null });
      try {
        await syncLanCredentials(deviceId, mgr);
      } catch {
        set({ lanSetupHint: 'Pair via Save Wi-Fi to enable LAN.' });
      }
      try {
        await syncWifiStatus(deviceId, mgr);
      } catch {
        set({ lanSetupHint: 'Wi-Fi was saved. LAN discovery may take a moment.' });
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Failed to save Wi-Fi settings.';
      set({ lastError: message });
      throw error instanceof Error ? error : new Error(message);
    } finally {
      set({ pendingCommand: false });
    }
  },

  controlAudio: async (action) => {
    const deviceId = get().selectedDeviceId;
    if (!deviceId) throw new Error('No active NEXUS device selected.');
    const device = get().devices[deviceId];
    if (!device?.capabilities.audio) {
      const message = 'Audio controls are not supported by this device.';
      set({ lastError: message });
      throw new Error(message);
    }

    set({ pendingCommand: true, lastError: null });
    try {
      const response = await sendDeviceCommand(
        ensureManagerBound(deviceId),
        'music.control',
        { action },
      );
      if (!isOk(response)) throw new Error(response.err.msg);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Audio command failed.';
      set({ lastError: message });
      throw error instanceof Error ? error : new Error(message);
    } finally {
      set({ pendingCommand: false });
    }
  },

  clearError: () => set({ lastError: null }),

  setPhoneNotificationsEnabled: async (enabled) => {
    await AsyncStorage.setItem(PHONE_NOTIFICATIONS_ENABLED_KEY, String(enabled));
    await setNativeForwardingEnabled(enabled);
    set({ phoneNotificationsEnabled: enabled });
  },

  forwardPhoneNotification: async (notification) => {
    const state = get();
    if (!state.phoneNotificationsEnabled || !state.selectedDeviceId) return;
    const deviceId = state.selectedDeviceId;
    const manager = connectionPool.get(deviceId);
    const snapshot = manager?.getSnapshot() ?? state.connections[deviceId];
    if (snapshot?.bleState !== 'connected' && snapshot?.lanState !== 'connected') return;
    const formatted = formatPhoneNotificationContent(notification);
    if (!formatted) return;

    if (!manager) return;
    try {
      const response = await manager.sendCommand('message.send', formatted);
      if (isOk(response)) set({ lastError: null });
    } catch {
      // Notification delivery is best-effort and must not interrupt app controls.
    }
  },

  onAppForeground: async () => {
    await connectionPool.reconcileAllOnForeground();
    const state = get();
    const deviceId = state.selectedDeviceId;
    if (!deviceId) return;
    const mgr = connectionPool.get(deviceId);
    if (!mgr) return;
    await refreshLiveDeviceState(deviceId, mgr).catch(() => undefined);
    if (mgr.getSnapshot().bleState === 'connected') {
      await mgr.refreshBleRssi().catch(() => undefined);
    }
  },
  }));

discoveryManager.subscribe((discovery) => {
  useDeviceStore.setState({ discovery });
});

addPhoneNotificationListener((notification) => {
  void useDeviceStore.getState().forwardPhoneNotification(notification);
});
