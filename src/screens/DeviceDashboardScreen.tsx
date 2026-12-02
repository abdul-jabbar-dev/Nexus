import React, { useMemo, useState } from 'react';
import {
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useDeviceStore } from '../data/DeviceRepository';
import { ConnectionStatus } from '../components/ConnectionStatus';
import { RootStackParamList } from '../navigation/types';
import { ThemeColors, useAppTheme } from '../theme/ThemeProvider';

type Props = NativeStackScreenProps<RootStackParamList, 'DeviceDashboard'>;

export default function DeviceDashboardScreen({ route, navigation }: Props) {
  const { colors } = useAppTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const { deviceId } = route.params;
  const device = useDeviceStore((state) => state.devices[deviceId]);
  const snapshot = useDeviceStore((state) => state.connections[deviceId]);
  const reconnectDevice = useDeviceStore((state) => state.reconnectDevice);
  const disconnectDevice = useDeviceStore((state) => state.disconnectDevice);
  const forgetDevice = useDeviceStore((state) => state.forgetDevice);
  const renameDevice = useDeviceStore((state) => state.renameDevice);
  const [nameInput, setNameInput] = useState(device?.displayName ?? '');

  if (!device) {
    return (
      <View style={styles.emptyWrap}>
        <Text style={styles.emptyText}>Device not found in registry.</Text>
      </View>
    );
  }

  const conn = snapshot?.connection ?? { status: 'saved' as const };
  const bleState = snapshot?.bleState ?? 'disconnected';
  const lanState = snapshot?.lanState ?? 'disconnected';
  const isOnline = conn.status === 'online';

  function confirmForget() {
    Alert.alert(
      `Forget ${device.displayName}?`,
      'This removes the saved device, cached settings, and stored credentials from this phone.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Forget Device',
          style: 'destructive',
          onPress: () => {
            void forgetDevice(deviceId)
              .then(() => navigation.goBack())
              .catch((error: unknown) =>
                Alert.alert(
                  'Could not forget device',
                  error instanceof Error ? error.message : 'Device data cleanup failed.',
                ),
              );
          },
        },
      ],
    );
  }

  const capEntries: Array<{ label: string; value: boolean | null }> = [
    { label: 'OLED Display', value: device.capabilities.oled },
    { label: 'Touch Sensors', value: device.capabilities.touch },
    { label: 'Gesture Control', value: device.capabilities.gestures },
    { label: 'Audio', value: device.capabilities.audio },
    { label: 'Battery Monitoring', value: device.capabilities.battery },
    { label: 'Wi-Fi', value: device.capabilities.wifi },
    { label: 'Bluetooth', value: device.capabilities.ble },
    { label: 'OTA Updates', value: device.capabilities.ota },
  ];

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      <Text style={styles.title}>{device.displayName}</Text>
      <View style={styles.modelBadge}>
        <Text style={styles.modelBadgeText}>{device.model ?? 'Model unavailable'}</Text>
      </View>

      <View style={styles.section}>
        <Text style={styles.sectionTitle}>Overview</Text>
        <ConnectionStatus connection={conn} bleState={bleState} lanState={lanState} />
        <InfoRow label="Device ID" value={device.deviceId} />
        <InfoRow label="Model" value={device.model ?? 'Unavailable'} />
        <InfoRow
          label="Active expression"
          value={device.cachedConfig.expression ?? 'Not reported'}
        />
        <InfoRow
          label="Personality"
          value={device.cachedConfig.personalityId ?? 'Not reported'}
        />
        <InfoRow
          label="Battery"
          value={
            device.capabilities.battery !== true
              ? 'Unsupported'
              : device.cachedConfig.batteryPct === null
                ? 'Not reported'
                : `${device.cachedConfig.batteryPct}%`
          }
        />
        <InfoRow
          label="Touch sensors"
          value={`${device.capabilities.touchSensorCount ?? 'Unverified'}${
            device.cachedConfig.lastTouch
              ? ` · Last event ${device.cachedConfig.lastTouch.gesture ?? 'Touch'} at ${new Date(device.cachedConfig.lastTouch.receivedAt).toLocaleTimeString()}`
              : ''
          }`}
        />
        <InfoRow label="Active transport" value={
          conn.status === 'online'
            ? conn.activeTransport === 'hybrid'
              ? 'BLE + LAN'
              : conn.activeTransport.toUpperCase()
            : 'None'
        } />
        <InfoRow label="Firmware" value={device.firmwareVersion ?? 'Unavailable'} />
        <InfoRow label="Hardware" value={device.hardwareVersion ?? 'Unavailable'} />
        <InfoRow
          label="Last Sync"
          value={
            device.cachedConfig.syncedAt
              ? `${new Date(device.cachedConfig.syncedAt).toLocaleString()}${isOnline ? '' : ' (Cached)'}`
              : 'Never'
          }
        />
      </View>

      <View style={styles.section}>
        <Text style={styles.sectionTitle}>Rename Companion</Text>
        <View style={styles.renameRow}>
          <TextInput
            value={nameInput}
            onChangeText={setNameInput}
            style={styles.input}
            placeholder="Companion name"
            placeholderTextColor={colors.textMuted}
          />
          <Pressable style={styles.smallBtn} onPress={() => void renameDevice(deviceId, nameInput)}>
            <Text style={styles.smallBtnText}>Save</Text>
          </Pressable>
        </View>
      </View>

      <View style={styles.section}>
        <Text style={styles.sectionTitle}>Capabilities</Text>
        {capEntries.map((cap) => (
          <InfoRow
            key={cap.label}
            label={cap.label}
            value={cap.value === null ? 'Unverified' : cap.value ? 'Supported' : 'Unsupported'}
          />
        ))}
        <InfoRow label="Touch sensors" value={device.capabilities.touchSensorCount?.toString() ?? 'Unverified'} />
        <InfoRow
          label="Features"
          value={device.features.length > 0 ? device.features.join(', ') : 'None reported'}
        />
      </View>

      <View style={styles.section}>
        <Text style={styles.sectionTitle}>Network</Text>
        <InfoRow
          label="Wi-Fi Status"
          value={
            device.cachedConfig.wifiConnected === null
              ? 'Unavailable'
              : device.cachedConfig.wifiConnected
                ? 'Connected'
                : 'Disconnected'
          }
        />
        <InfoRow label="SSID" value={device.cachedConfig.wifiSsid ?? 'Unavailable'} />
        <InfoRow
          label="Wi-Fi IP"
          value={
            device.cachedConfig.wifiConnected === false
              ? 'Not connected'
              : device.cachedConfig.ipAddress ?? device.lanMetadata?.ip ?? 'Unavailable'
          }
        />
        <InfoRow
          label="BLE Signal"
          value={snapshot?.bleRssi == null ? 'Unavailable' : `${snapshot.bleRssi} dBm`}
        />
        <InfoRow
          label="Wi-Fi Signal"
          value={device.cachedConfig.wifiRssi == null ? 'Unavailable' : `${device.cachedConfig.wifiRssi} dBm`}
        />
        <InfoRow label="Hostname" value={device.lanMetadata?.hostname ?? 'Unavailable'} />
        <InfoRow label="Preferred Transport" value={device.preferredTransport.toUpperCase()} />
      </View>

      <View style={styles.actions}>
        <Pressable style={styles.primaryBtn} onPress={() => void reconnectDevice(deviceId)}>
          <Text style={styles.primaryBtnText}>Reconnect</Text>
        </Pressable>
        <Pressable style={styles.secondaryBtn} onPress={() => void disconnectDevice(deviceId)}>
          <Text style={styles.secondaryBtnText}>Disconnect</Text>
        </Pressable>
        <Pressable style={styles.dangerBtn} onPress={confirmForget}>
          <Text style={styles.dangerBtnText}>Forget Device</Text>
        </Pressable>
      </View>
    </ScrollView>
  );
}

function InfoRow({ label, value }: { label: string; value: string }) {
  const { colors } = useAppTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  return (
    <View style={styles.infoRow}>
      <Text style={styles.infoLabel}>{label}</Text>
      <Text style={styles.infoValue}>{value}</Text>
    </View>
  );
}

function createStyles(colors: ThemeColors) {
return StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background },
  content: { padding: 20, gap: 16, paddingBottom: 36 },
  emptyWrap: { flex: 1, backgroundColor: colors.background, justifyContent: 'center', alignItems: 'center' },
  emptyText: { color: colors.textMuted, fontSize: 15 },
  title: { color: colors.text, fontSize: 22, fontWeight: '700' },
  modelBadge: { alignSelf: 'flex-start', backgroundColor: colors.surface, borderRadius: 9, paddingHorizontal: 10, paddingVertical: 5 },
  modelBadgeText: { color: colors.accent, fontSize: 12, fontWeight: '700' },
  section: {
    backgroundColor: colors.surface,
    borderRadius: 18,
    padding: 16,
    gap: 10,
    borderWidth: 1,
    borderColor: colors.surfaceBorder,
  },
  sectionTitle: { color: colors.text, fontSize: 15, fontWeight: '700' },
  infoRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: 4,
  },
  infoLabel: { color: colors.textMuted, fontSize: 13 },
  infoValue: { color: colors.text, fontSize: 13, fontWeight: '600' },
  renameRow: { flexDirection: 'row', gap: 10 },
  input: {
    flex: 1,
    backgroundColor: colors.background,
    color: colors.text,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  smallBtn: {
    backgroundColor: colors.accent,
    paddingHorizontal: 16,
    justifyContent: 'center',
    borderRadius: 10,
  },
  smallBtnText: { color: colors.onAccent, fontWeight: '700' },
  actions: { gap: 10 },
  primaryBtn: {
    backgroundColor: colors.accent,
    paddingVertical: 14,
    borderRadius: 14,
    alignItems: 'center',
  },
  primaryBtnText: { color: colors.onAccent, fontWeight: '700', fontSize: 15 },
  secondaryBtn: {
    backgroundColor: colors.surface,
    paddingVertical: 14,
    borderRadius: 14,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: colors.surfaceBorder,
  },
  secondaryBtnText: { color: colors.text, fontWeight: '600', fontSize: 15 },
  dangerBtn: {
    backgroundColor: colors.danger,
    paddingVertical: 14,
    borderRadius: 14,
    alignItems: 'center',
  },
  dangerBtnText: { color: colors.onAccent, fontWeight: '700', fontSize: 15 },
});
}
