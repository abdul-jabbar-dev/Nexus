/**
 * Capabilities reported by NEXUS firmware across supported hardware models.
 * Unknown/unreported capabilities remain null so the UI never claims
 * support for unverified hardware features.
 */
export interface DeviceCapabilities {
  oled: boolean | null;
  touch: boolean | null;
  touchSensorCount: number | null;
  gestures: boolean | null;
  supportedGestures: string[] | null;
  audio: boolean | null;
  battery: boolean | null;
  wifi: boolean | null;
  ble: boolean | null;
  ota: boolean | null;
  features: string[];
}

export const UNKNOWN_CAPABILITIES: DeviceCapabilities = {
  oled: null,
  touch: null,
  touchSensorCount: null,
  gestures: null,
  supportedGestures: null,
  audio: null,
  battery: null,
  wifi: null,
  ble: null,
  ota: null,
  features: [],
};
