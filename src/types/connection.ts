export type PreferredTransport = 'auto' | 'ble' | 'lan';

export type TransportStatus = 'unavailable' | 'disconnected' | 'connecting' | 'connected' | 'error';

/**
 * Explicit discriminated union for per-device live connection state.
 * Saved registry status is tracked separately from live connectivity.
 */
export type DeviceConnectionState =
  | { status: 'saved' }
  | { status: 'disconnected'; reason?: string }
  | { status: 'connecting'; transport: 'ble' | 'lan' }
  | { status: 'authenticating'; transport: 'ble' | 'lan' }
  | { status: 'online'; activeTransport: 'ble' | 'lan' | 'hybrid' }
  | { status: 'reconnecting'; attempt: number; nextRetryAt: number; reason?: string }
  | { status: 'offline'; reason?: string }
  | { status: 'error'; code: ConnectionErrorCode; message: string };

export type ConnectionErrorCode =
  | 'CONTRACT_BLOCKED'
  | 'BLUETOOTH_DISABLED'
  | 'PERMISSION_DENIED'
  | 'DEVICE_NOT_FOUND'
  | 'BLE_SCAN_TIMEOUT'
  | 'BLE_CONNECTION_FAILED'
  | 'AUTH_FAILED'
  | 'UNSUPPORTED_FIRMWARE'
  | 'WIFI_PROVISION_FAILED'
  | 'LAN_UNREACHABLE'
  | 'INVALID_RESPONSE'
  | 'REQUEST_TIMEOUT'
  | 'DUPLICATE_REQUEST'
  | 'UNKNOWN';

export interface DeviceConnectionSnapshot {
  deviceId: string;
  connection: DeviceConnectionState;
  bleState: TransportStatus;
  lanState: TransportStatus;
  bleRssi?: number | null;
  lastError: { code: ConnectionErrorCode; message: string } | null;
  lastSyncedAt: number | null;
  explicitlyDisconnected: boolean;
}
