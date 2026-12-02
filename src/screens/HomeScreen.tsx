import React from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useDeviceStore } from '../data/DeviceRepository';
import { ConnectionStatus } from '../components/ConnectionStatus';
import { DeviceCard } from '../components/DeviceCard';
import { EmptyDevicesState } from '../components/EmptyDevicesState';
import { PetFace } from '../components/PetFace';
import { StatusChip } from '../components/StatusChip';
import { RootStackParamList } from '../navigation/types';
import { colors } from '../theme/colors';

type Nav = NativeStackNavigationProp<RootStackParamList>;

export default function HomeScreen() {
  const navigation = useNavigation<Nav>();
  const { devices, connections, selectedDeviceId, selectDevice } = useDeviceStore();

  const savedList = Object.values(devices);
  const activeDevice = selectedDeviceId ? devices[selectedDeviceId] ?? null : null;
  const activeSnap = selectedDeviceId ? connections[selectedDeviceId] : undefined;

  const bleConnected = activeSnap?.bleState === 'connected';
  const lanConnected = activeSnap?.lanState === 'connected';
  const batteryPct = activeDevice?.cachedConfig.batteryPct ?? null;
  const expression = activeDevice?.cachedConfig.expression ?? 'sleepy';

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      <View style={styles.brandHeader}>
        <View>
          <Text style={styles.brandTitle}>NEXUS Companion</Text>
          <Text style={styles.brandSubtitle}>ESP32-WROOM-DA Hybrid Controller</Text>
        </View>
        <Pressable
          style={styles.connectHeaderBtn}
          onPress={() => navigation.navigate('ConnectCompanion')}
        >
          <Text style={styles.connectHeaderBtnText}>Connect Companion</Text>
        </Pressable>
      </View>

      {activeDevice ? (
        <View style={styles.activeCard}>
          <View style={styles.statusRow}>
            <StatusChip label="Bluetooth" ok={bleConnected} />
            <StatusChip label="Wi-Fi / LAN" ok={lanConnected} />
            {batteryPct !== null && (
              <StatusChip label={`${batteryPct}%`} ok={batteryPct > 20} />
            )}
          </View>

          <PetFace expression={expression} size={150} />
          <Text style={styles.activeName}>{activeDevice.displayName}</Text>
          <Text style={styles.activeMeta}>
            Model: {activeDevice.model ?? 'Unavailable'}  •  FW:{' '}
            {activeDevice.firmwareVersion ?? 'Unavailable'}
          </Text>

          <ConnectionStatus
            connection={activeSnap?.connection ?? { status: 'saved' }}
            bleState={activeSnap?.bleState ?? 'disconnected'}
            lanState={activeSnap?.lanState ?? 'disconnected'}
          />

          <Pressable
            style={styles.dashboardBtn}
            onPress={() =>
              navigation.navigate('DeviceDashboard', { deviceId: activeDevice.deviceId })
            }
          >
            <Text style={styles.dashboardBtnText}>Open Device Dashboard</Text>
          </Pressable>
        </View>
      ) : (
        <EmptyDevicesState onConnectPress={() => navigation.navigate('ConnectCompanion')} />
      )}

      <View style={styles.sectionHeader}>
        <Text style={styles.sectionTitle}>My Devices ({savedList.length})</Text>
      </View>

      {savedList.length > 0 ? (
        <View style={styles.deviceList}>
          {savedList.map((device) => (
            <DeviceCard
              key={device.deviceId}
              device={device}
              snapshot={connections[device.deviceId]}
              selected={device.deviceId === selectedDeviceId}
              onSelect={() => void selectDevice(device.deviceId)}
              onOpenDashboard={() =>
                navigation.navigate('DeviceDashboard', { deviceId: device.deviceId })
              }
            />
          ))}
        </View>
      ) : (
        <Text style={styles.emptyListHint}>
          Saved companions will persist here across app and device restarts.
        </Text>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background },
  content: { padding: 20, gap: 18, paddingBottom: 36 },
  brandHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 12,
  },
  brandTitle: { fontSize: 22, fontWeight: '800', color: colors.text },
  brandSubtitle: { fontSize: 12, color: colors.textMuted, marginTop: 2 },
  connectHeaderBtn: {
    backgroundColor: colors.accent,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 12,
  },
  connectHeaderBtnText: { color: colors.onAccent, fontSize: 12, fontWeight: '700' },
  activeCard: {
    backgroundColor: colors.surface,
    borderRadius: 24,
    padding: 20,
    alignItems: 'center',
    gap: 12,
    borderWidth: 1,
    borderColor: colors.divider,
  },
  statusRow: { flexDirection: 'row', gap: 8, flexWrap: 'wrap', justifyContent: 'center' },
  activeName: { fontSize: 20, fontWeight: '700', color: colors.text },
  activeMeta: { fontSize: 12, color: colors.textMuted },
  dashboardBtn: {
    marginTop: 4,
    backgroundColor: colors.background,
    paddingHorizontal: 18,
    paddingVertical: 10,
    borderRadius: 12,
  },
  dashboardBtnText: { color: colors.accent, fontWeight: '700', fontSize: 13 },
  sectionHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  sectionTitle: { fontSize: 16, fontWeight: '700', color: colors.text },
  deviceList: { gap: 12 },
  emptyListHint: { color: colors.textMuted, fontSize: 13 },
});
