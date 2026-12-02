export type ExpressionName =
  | 'happy'
  | 'calm'
  | 'playful'
  | 'sleepy'
  | 'surprised'
  | 'sad'
  | 'angry'
  | 'thinking'
  | 'love';

export type PersonalityId = 'CALM' | 'HAPPY' | 'PLAYFUL' | 'SLEEPY';
export type FacePreset = 'NORMAL' | 'CAT' | 'TIGER' | 'PANDA' | 'TIME';
export type GestureProfile = 'DEFAULT' | 'MEDIA' | 'MINIMAL' | 'OFF';

export interface HardwareSettings {
  awake?: boolean;
  brightness?: number;
  nightMode?: boolean;
  autoPanelRotate?: boolean;
}

export interface CachedDeviceConfiguration {
  expression: ExpressionName | null;
  personalityId: string | null;
  facePreset: FacePreset | null;
  gestureProfile: GestureProfile | null;
  awake: boolean | null;
  brightness: number | null;
  nightMode: boolean | null;
  autoPanelRotate: boolean | null;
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
  facePreset: null,
  gestureProfile: null,
  awake: null,
  brightness: null,
  nightMode: null,
  autoPanelRotate: null,
  gestureMappings: null,
  batteryPct: null,
  wifiConnected: null,
  wifiSsid: null,
  wifiRssi: null,
  syncedAt: null,
};
