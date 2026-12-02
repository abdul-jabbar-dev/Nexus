import { NativeEventEmitter, NativeModules, Platform, EmitterSubscription } from 'react-native';

export interface PhoneNotification {
  source?: string;
  body?: string;
  appLabel?: string;
  title?: string;
  text?: string;
}

export interface FormattedPhoneNotification {
  source: string;
  body: string;
  text: string;
}

interface PhoneNotificationNativeModule {
  isNotificationAccessEnabled(): Promise<boolean>;
  openNotificationAccessSettings(): Promise<void>;
  setForwardingEnabled(enabled: boolean): Promise<void>;
}

const nativeModule = Platform.OS === 'android'
  ? NativeModules.PhoneNotificationBridge as PhoneNotificationNativeModule | undefined
  : undefined;
const emitter = nativeModule ? new NativeEventEmitter(NativeModules.PhoneNotificationBridge) : null;

export function isNotificationListenerAvailable(): boolean {
  return Boolean(nativeModule && emitter);
}

export async function isNotificationAccessEnabled(): Promise<boolean> {
  return nativeModule ? nativeModule.isNotificationAccessEnabled() : false;
}

export async function openNotificationAccessSettings(): Promise<void> {
  if (!nativeModule) {
    throw new Error('Phone notification forwarding is available on Android only.');
  }
  await nativeModule.openNotificationAccessSettings();
}

export async function setNativeForwardingEnabled(enabled: boolean): Promise<void> {
  if (nativeModule) await nativeModule.setForwardingEnabled(enabled);
}

export function addPhoneNotificationListener(
  listener: (notification: PhoneNotification) => void,
): EmitterSubscription | null {
  if (!emitter) return null;
  return emitter.addListener('phoneNotification', listener);
}

export function formatPhoneNotification(notification: PhoneNotification): string {
  return formatPhoneNotificationContent(notification)?.text ?? '';
}

export function formatPhoneNotificationContent(
  notification: PhoneNotification,
): FormattedPhoneNotification | null {
  const rawSource = typeof notification.source === 'string'
    ? notification.source
    : notification.appLabel;
  const source = (typeof rawSource === 'string' ? rawSource.trim() : '')
    .slice(0, 24)
    .trim();
  const rawBody = typeof notification.body === 'string'
    ? notification.body
    : notification.title && notification.text && notification.title !== notification.text
      ? `${notification.title}: ${notification.text}`
      : notification.text || notification.title;
  const body = typeof rawBody === 'string' ? rawBody.trim().slice(0, 96).trim() : '';
  if (!body) return null;

  const normalizedSource = source || 'Notification';
  const combined = `${normalizedSource}: ${body}`;
  const text = combined.length > 64 ? `${combined.slice(0, 63).trimEnd()}…` : combined;
  return { source: normalizedSource, body, text };
}
