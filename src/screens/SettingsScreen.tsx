import React from 'react';
import { View, Text, StyleSheet, Pressable, Alert } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useDeviceStore } from '../data/DeviceRepository';
import { describeConnectionState } from '../components/ConnectionStatus';
import { RootStackParamList } from '../navigation/types';
import { colors } from '../theme/colors';

type Nav = NativeStackNavigationProp<RootStackParamList>;

export default function SettingsScreen() {
  const navigation = useNavigation<Nav>();
  const {
    devices,
    connections,
    selectedDeviceId,
    disconnectDevice,
    forgetDevice,
  } = useDeviceStore();

  const activeDevice = selectedDeviceId ? devices[selectedDeviceId] : null;
  const activeSnap = selectedDeviceId ? connections[selectedDeviceId] : undefined;

  function confirmForget() {
    if (!activeDevice) return;
    Alert.alert(
      `Forget ${activeDevice.displayName}?`,
      'This removes the saved device, cached settings, and stored credentials from this phone.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Forget Device',
          style: 'destructive',
          onPress: () => {
            void forgetDevice(activeDevice.deviceId);
          },
        },
      ],
    );
  }

  return (
    <View style={styles.container}>
      <Row label="Active companion" value={activeDevice?.displayName ?? 'None'} />
      <Row label="Device ID" value={activeDevice?.deviceId ?? '—'} />
      <Row label="Firmware version" value={activeDevice?.firmwareVersion ?? 'Unavailable'} />
      <Row
        label="Connection"
        value={activeSnap ? describeConnectionState(activeSnap.connection) : 'No device selected'}
      />

      <Pressable
        style={styles.primaryButton}
        onPress={() => navigation.navigate('ConnectCompanion')}
      >
        <Text style={styles.primaryButtonText}>Find NEXUS Devices</Text>
      </Pressable>

      {activeDevice ? (
        <>
          <Pressable
            style={styles.secondaryButton}
            onPress={() => void disconnectDevice(activeDevice.deviceId)}
          >
            <Text style={styles.secondaryButtonText}>Disconnect</Text>
          </Pressable>

          <Pressable style={styles.dangerButton} onPress={confirmForget}>
            <Text style={styles.dangerButtonText}>Forget Device</Text>
          </Pressable>
        </>
      ) : null}
    </View>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.row}>
      <Text style={styles.label}>{label}</Text>
      <Text style={styles.value}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, padding: 20, backgroundColor: colors.background },
  row: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: colors.divider,
  },
  label: { color: colors.textMuted },
  value: { color: colors.text, fontWeight: '600' },
  primaryButton: {
    marginTop: 24,
    borderRadius: 16,
    paddingVertical: 14,
    alignItems: 'center',
    backgroundColor: colors.accent,
  },
  primaryButtonText: { color: colors.onAccent, fontWeight: '700' },
  secondaryButton: {
    marginTop: 12,
    borderRadius: 16,
    paddingVertical: 14,
    alignItems: 'center',
    backgroundColor: colors.surface,
  },
  secondaryButtonText: { color: colors.text, fontWeight: '600' },
  dangerButton: {
    marginTop: 12,
    borderRadius: 16,
    paddingVertical: 14,
    alignItems: 'center',
    backgroundColor: colors.danger,
  },
  dangerButtonText: { color: colors.onAccent, fontWeight: '700' },
});
