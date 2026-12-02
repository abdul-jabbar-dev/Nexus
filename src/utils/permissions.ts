import { Linking, PermissionsAndroid, Platform } from 'react-native';

export interface PermissionCheckResult {
  granted: boolean;
  blockedPermanently: boolean;
  deniedPermissions: string[];
}

export function getRequiredBlePermissions(): string[] {
  if (Platform.OS !== 'android') return [];
  const apiLevel = typeof Platform.Version === 'number' ? Platform.Version : Number(Platform.Version);

  if (apiLevel >= 31) {
    return [
      PermissionsAndroid.PERMISSIONS.BLUETOOTH_SCAN,
      PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT,
    ];
  }

  return [PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION];
}

export async function requestBlePermissions(): Promise<PermissionCheckResult> {
  if (Platform.OS !== 'android') {
    return { granted: true, blockedPermanently: false, deniedPermissions: [] };
  }

  const required = getRequiredBlePermissions();
  const statuses = await PermissionsAndroid.requestMultiple(
    required as Array<(typeof PermissionsAndroid.PERMISSIONS)[keyof typeof PermissionsAndroid.PERMISSIONS]>,
  );

  const deniedPermissions: string[] = [];
  let blockedPermanently = false;

  for (const perm of required) {
    const result = statuses[perm as keyof typeof statuses];
    if (result !== PermissionsAndroid.RESULTS.GRANTED) {
      deniedPermissions.push(perm);
      if (result === PermissionsAndroid.RESULTS.NEVER_ASK_AGAIN) {
        blockedPermanently = true;
      }
    }
  }

  return {
    granted: deniedPermissions.length === 0,
    blockedPermanently,
    deniedPermissions,
  };
}

export async function openAppPermissionSettings(): Promise<void> {
  await Linking.openSettings();
}
