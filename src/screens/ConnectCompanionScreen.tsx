import React, { useCallback, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useDeviceStore } from '../data/DeviceRepository';
import { DiscoveryStatus } from '../components/DiscoveryStatus';
import { RootStackParamList } from '../navigation/types';
import { getContractBlockers } from '../protocol/firmwareContract';
import { DiscoveredDevice } from '../types/device';
import { openAppPermissionSettings } from '../utils/permissions';
import { colors } from '../theme/colors';

type Nav = NativeStackNavigationProp<RootStackParamList, 'ConnectCompanion'>;

export default function ConnectCompanionScreen() {
  const navigation = useNavigation<Nav>();
  const [connectingKey, setConnectingKey] = useState<string | null>(null);
  const {
    discovery,
    permissionBlocked,
    lastError,
    refreshDiscovery,
    stopDiscovery,
    connectDiscoveredDevice,
    clearError,
  } = useDeviceStore();

  const blockers = getContractBlockers();

  useFocusEffect(
    useCallback(() => {
      const timer = setTimeout(() => {
        void refreshDiscovery();
      }, 350);

      return () => {
        clearTimeout(timer);
        stopDiscovery();
      };
    }, [refreshDiscovery, stopDiscovery]),
  );

  async function handleConnect(item: DiscoveredDevice) {
    if (connectingKey !== null) return;
    clearError();
    setConnectingKey(item.key);
    try {
      await connectDiscoveredDevice(item);
      navigation.reset({
        index: 0,
        routes: [{ name: 'MainTabs' }],
      });
    } catch {
      // Error surfaced via store.lastError
    } finally {
      setConnectingKey(null);
    }
  }

  return (
    <View style={styles.container}>
      <View style={styles.header}>
        <Text style={styles.title}>Find NEXUS Devices</Text>
        <Pressable
          style={[styles.refreshBtn, discovery.status === 'scanning' && styles.refreshBtnDisabled]}
          onPress={() => void refreshDiscovery()}
          disabled={discovery.status === 'scanning'}
        >
          {discovery.status === 'scanning' ? (
            <ActivityIndicator size="small" color={colors.onAccent} />
          ) : (
            <Text style={styles.refreshText}>Refresh</Text>
          )}
        </Pressable>
      </View>

      <DiscoveryStatus snapshot={discovery} />

      {blockers.length > 0 && (
        <View style={styles.blockerBox}>
          <Text style={styles.blockerTitle}>Firmware Contract Required</Text>
          {blockers.map((b) => (
            <Text key={b} style={styles.blockerText}>
              • {b}
            </Text>
          ))}
        </View>
      )}

      {discovery.bleStatus === 'permission_denied' && (
        <View style={styles.errorBox}>
          <Text style={styles.errorTitle}>Bluetooth Permission Required</Text>
          <Text style={styles.errorText}>{discovery.bleMessage}</Text>
          <View style={styles.errorActions}>
            <Pressable style={styles.secondaryBtn} onPress={() => void refreshDiscovery()}>
              <Text style={styles.secondaryBtnText}>Retry</Text>
            </Pressable>
            {permissionBlocked && (
              <Pressable style={styles.secondaryBtn} onPress={() => void openAppPermissionSettings()}>
                <Text style={styles.secondaryBtnText}>Open Settings</Text>
              </Pressable>
            )}
          </View>
        </View>
      )}

      {lastError ? (
        <View style={styles.errorBox}>
          <Text style={styles.errorText}>{lastError}</Text>
        </View>
      ) : null}

      <Text style={styles.sectionTitle}>Available Devices</Text>
      <FlatList
        data={discovery.devices}
        keyExtractor={(d) => d.key}
        contentContainerStyle={styles.listContent}
        renderItem={({ item }) => {
          const isConnecting = connectingKey === item.key;
          return (
            <View style={styles.deviceCard}>
              <View style={styles.deviceInfo}>
                <Text style={styles.deviceName}>{item.displayName}</Text>
                <Text style={styles.deviceMeta}>
                  ID: {item.verifiedDeviceId ?? 'Unverified'}
                </Text>
                <Text style={styles.deviceMeta}>
                  BLE: {item.sources.ble ? 'Available' : 'Not discovered'}
                  {item.ble?.rssi != null ? ` (${item.ble.rssi} dBm)` : ''}
                  {'  •  '}
                  LAN: {item.sources.lan ? 'Available' : 'Not discovered'}
                </Text>
              </View>
              <Pressable
                style={[styles.connectBtn, connectingKey !== null && styles.connectBtnDisabled]}
                onPress={() => void handleConnect(item)}
                disabled={connectingKey !== null}
              >
                {isConnecting ? (
                  <ActivityIndicator size="small" color={colors.onAccent} />
                ) : (
                  <Text style={styles.connectBtnText}>Connect</Text>
                )}
              </Pressable>
            </View>
          );
        }}
        ListEmptyComponent={
          <View style={styles.emptyBox}>
            <Text style={styles.emptyText}>
              {discovery.status === 'scanning'
                ? 'Searching for nearby NEXUS devices…'
                : 'No NEXUS devices discovered yet.'}
            </Text>
          </View>
        }
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, padding: 20, backgroundColor: colors.background, gap: 14 },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  title: { fontSize: 22, fontWeight: '700', color: colors.text },
  refreshBtn: {
    backgroundColor: colors.accent,
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 12,
    minWidth: 88,
    alignItems: 'center',
  },
  refreshBtnDisabled: { opacity: 0.7 },
  refreshText: { color: colors.onAccent, fontWeight: '700', fontSize: 14 },
  blockerBox: {
    backgroundColor: '#2A2212',
    borderRadius: 14,
    padding: 12,
    borderWidth: 1,
    borderColor: colors.warn,
    gap: 4,
  },
  blockerTitle: { color: colors.warn, fontWeight: '700', fontSize: 13 },
  blockerText: { color: '#F5E6C8', fontSize: 12 },
  errorBox: {
    backgroundColor: '#2E161B',
    borderRadius: 14,
    padding: 12,
    borderWidth: 1,
    borderColor: colors.danger,
    gap: 8,
  },
  errorTitle: { color: '#FF8A8A', fontWeight: '700', fontSize: 13 },
  errorText: { color: '#FFFFFF', fontSize: 12 },
  errorActions: { flexDirection: 'row', gap: 10 },
  secondaryBtn: {
    backgroundColor: colors.surface,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10,
  },
  secondaryBtnText: { color: colors.text, fontSize: 12, fontWeight: '600' },
  sectionTitle: { color: colors.text, fontSize: 15, fontWeight: '700' },
  listContent: { gap: 10, paddingBottom: 24 },
  deviceCard: {
    backgroundColor: colors.surface,
    borderRadius: 16,
    padding: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  deviceInfo: { flex: 1, gap: 4 },
  deviceName: { color: colors.text, fontSize: 16, fontWeight: '700' },
  deviceMeta: { color: colors.textMuted, fontSize: 12 },
  connectBtn: {
    backgroundColor: colors.accent,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 12,
    minWidth: 82,
    alignItems: 'center',
  },
  connectBtnDisabled: { opacity: 0.7 },
  connectBtnText: { color: colors.onAccent, fontWeight: '700', fontSize: 13 },
  emptyBox: {
    backgroundColor: colors.surface,
    borderRadius: 16,
    padding: 20,
    alignItems: 'center',
  },
  emptyText: { color: colors.textMuted, fontSize: 13, textAlign: 'center' },
});
