export type ExpressionName =
  | 'happy'
  | 'sad'
  | 'sleepy'
  | 'surprised'
  | 'love'
  | 'angry'
  | 'playful';

export interface CachedDeviceConfiguration {
  expression: ExpressionName | null;
  personalityId: string | null;
  gestureMappings: Record<string, string> | null;
  batteryPct: number | null;
  wifiConnected: boolean | null;
  wifiSsid: string | null;
  wifiRssi: number | null;
  syncedAt: number | null;
}

export const EMPTY_CACHED_CONFIGURATION: CachedDeviceConfiguration = {
  expression: null,
  personalityId: null,
  gestureMappings: null,
  batteryPct: null,
  wifiConnected: null,
  wifiSsid: null,
  wifiRssi: null,
  syncedAt: null,
};
