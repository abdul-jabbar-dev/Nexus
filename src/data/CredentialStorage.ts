import * as Keychain from 'react-native-keychain';

export interface DeviceCredentials {
  deviceToken: string;
  signingKey: string;
}

const SERVICE_PREFIX = 'com.nexuscompanion.device.';

function serviceName(deviceId: string): string {
  if (!deviceId.trim()) {
    throw new Error('CredentialStorage: deviceId is required');
  }
  return `${SERVICE_PREFIX}${deviceId}`;
}

export async function saveDeviceCredentials(
  deviceId: string,
  credentials: DeviceCredentials,
): Promise<void> {
  const payload = JSON.stringify(credentials);
  const result = await Keychain.setGenericPassword(deviceId, payload, {
    service: serviceName(deviceId),
    accessible: Keychain.ACCESSIBLE.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
  });
  if (!result) {
    throw new Error('CredentialStorage: failed to store device credentials in Keychain');
  }
}

export async function getDeviceCredentials(deviceId: string): Promise<DeviceCredentials | null> {
  const result = await Keychain.getGenericPassword({
    service: serviceName(deviceId),
  });
  if (!result) {
    return null;
  }
  try {
    const parsed = JSON.parse(result.password) as Partial<DeviceCredentials>;
    if (typeof parsed.deviceToken === 'string' && typeof parsed.signingKey === 'string') {
      return {
        deviceToken: parsed.deviceToken,
        signingKey: parsed.signingKey,
      };
    }
    return null;
  } catch {
    return null;
  }
}

export async function removeDeviceCredentials(deviceId: string): Promise<void> {
  const removed = await Keychain.resetGenericPassword({
    service: serviceName(deviceId),
  });
  if (!removed) {
    throw new Error('CredentialStorage: failed to remove device credentials from Keychain');
  }
}
