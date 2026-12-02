import React, { useCallback, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useShallow } from 'zustand/react/shallow';
import { useDeviceStore } from '../data/DeviceRepository';
import { DeviceCard } from '../components/DeviceCard';
import { DiscoveryStatus } from '../components/DiscoveryStatus';
import { NexusIllustration } from '../components/NexusIllustration';
import { RootStackParamList } from '../navigation/types';
import { getContractBlockers } from '../protocol/firmwareContract';
import { DiscoveredDevice } from '../types/device';
import { openAppPermissionSettings } from '../utils/permissions';
import { ThemeColors, useAppTheme } from '../theme/ThemeProvider';

type Nav = NativeStackNavigationProp<RootStackParamList, 'ConnectCompanion'>;

export default function ConnectCompanionScreen() {
  const { colors } = useAppTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const navigation = useNavigation<Nav>();
  const [connectingKey, setConnectingKey] = useState<string | null>(null);
  const savedDevices = useDeviceStore(useShallow((state) => Object.values(state.devices)));
  const connections = useDeviceStore((state) => state.connections);
  const selectedDeviceId = useDeviceStore((state) => state.selectedDeviceId);
  const discovery = useDeviceStore((state) => state.discovery);
  const permissionBlocked = useDeviceStore((state) => state.permissionBlocked);
  const lastError = useDeviceStore((state) => state.lastError);
  const refreshDiscovery = useDeviceStore((state) => state.refreshDiscovery);
  const stopDiscovery = useDeviceStore((state) => state.stopDiscovery);
  const connectDiscoveredDevice = useDeviceStore((state) => state.connectDiscoveredDevice);
  const selectDevice = useDeviceStore((state) => state.selectDevice);
  const reconnectDevice = useDeviceStore((state) => state.reconnectDevice);
  const clearError = useDeviceStore((state) => state.clearError);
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

  function showTroubleshooting() {
    Alert.alert(
      "Can't Find Your Device?",
      'Check that your NEXUS is powered on, Bluetooth is enabled, and Nearby Devices permission is allowed.',
      [
        { text: 'OK', style: 'cancel' },
        ...(permissionBlocked
          ? [{ text: 'Open Settings', onPress: () => void openAppPermissionSettings() }]
          : []),
      ],
    );
  }

  async function handleConnect(item: DiscoveredDevice) {
    if (connectingKey !== null) return;
    clearError();
    setConnectingKey(item.key);
    try {
      await connectDiscoveredDevice(item);
      navigation.reset({ index: 0, routes: [{ name: 'MainTabs' }] });
    } catch {
      // The repository exposes connection errors through its shared state.
    } finally {
      setConnectingKey(null);
    }
  }

  async function handleSavedDevice(deviceId: string) {
    if (connectingKey !== null) return;
    clearError();
    setConnectingKey(deviceId);
    try {
      await selectDevice(deviceId);
      await reconnectDevice(deviceId);
      const snapshot = useDeviceStore.getState().connections[deviceId];
      if (snapshot?.bleState !== 'connected' && snapshot?.lanState !== 'connected') return;
      navigation.reset({ index: 0, routes: [{ name: 'MainTabs' }] });
    } catch {
      // The repository exposes connection errors through its shared state.
    } finally {
      setConnectingKey(null);
    }
  }

  return (
    <View style={styles.container}>
      <View style={styles.header}>
        <Pressable onPress={() => navigation.goBack()} style={styles.headerButton} accessibilityLabel="Close">
          <Text style={styles.headerIcon}>×</Text>
        </Pressable>
        <View style={styles.headerTitleWrap}>
          <Text style={styles.eyebrow}>NEXUS COMPANION</Text>
          <Text style={styles.title}>My Devices</Text>
        </View>
        <Pressable
          style={[styles.refreshBtn, discovery.status === 'scanning' && styles.refreshBtnDisabled]}
          onPress={() => void refreshDiscovery()}
          disabled={discovery.status === 'scanning'}
          accessibilityLabel="Scan for devices"
        >
          {discovery.status === 'scanning'
            ? <ActivityIndicator size="small" color={colors.accent} />
            : <Text style={styles.refreshText}>＋</Text>}
        </Pressable>
      </View>

      <ScrollView contentContainerStyle={styles.scrollContent}>
        <View style={styles.hero}>
          <NexusIllustration compact />
          <Text style={styles.heroTitle}>Your companions, connected.</Text>
          <Text style={styles.heroSubtitle}>Switch between saved devices or find a new one nearby.</Text>
        </View>

        {blockers.length > 0 ? (
          <View style={styles.notice}>
            <Text style={styles.noticeTitle}>Firmware Contract Required</Text>
            {blockers.map((blocker) => <Text key={blocker} style={styles.noticeText}>• {blocker}</Text>)}
          </View>
        ) : null}

        {discovery.bleStatus === 'permission_denied' ? (
          <View style={styles.notice}>
            <Text style={styles.noticeTitle}>Bluetooth Permission Required</Text>
            <Text style={styles.noticeText}>{discovery.bleMessage}</Text>
            <Pressable onPress={() => void refreshDiscovery()} style={styles.retryButton}>
              <Text style={styles.retryText}>Try Again</Text>
            </Pressable>
            {permissionBlocked ? (
              <Pressable onPress={() => void openAppPermissionSettings()} style={styles.retryButton}>
                <Text style={styles.retryText}>Open Settings</Text>
              </Pressable>
            ) : null}
          </View>
        ) : null}

        {lastError ? (
          <View style={styles.errorBanner}>
            <Text style={styles.errorText}>{lastError}</Text>
            <Pressable onPress={clearError} accessibilityLabel="Dismiss error">
              <Text style={styles.dismiss}>×</Text>
            </Pressable>
          </View>
        ) : null}

        {savedDevices.length > 0 ? (
          <>
            <Text style={styles.sectionTitle}>Saved Devices</Text>
            <View style={styles.cardList}>
              {savedDevices.map((device) => (
                <DeviceCard
                  key={device.deviceId}
                  device={device}
                  snapshot={connections[device.deviceId]}
                  selected={device.deviceId === selectedDeviceId}
                  onSelect={() => void handleSavedDevice(device.deviceId)}
                  onOpenDashboard={() =>
                    navigation.navigate('DeviceDashboard', { deviceId: device.deviceId })
                  }
                />
              ))}
            </View>
          </>
        ) : null}

        <View style={styles.discoverHeading}>
          <Text style={styles.sectionTitle}>Nearby Devices</Text>
          <Text style={styles.discoverNote}>BLE · Local Network</Text>
        </View>
        <DiscoveryStatus snapshot={discovery} />
        {discovery.devices.length ? (
          <View style={styles.cardList}>
            {discovery.devices.map((item) => {
              const isConnecting = connectingKey === item.key;
              const sources = [
                item.sources.ble ? 'BLE' : null,
                item.sources.lan ? 'LAN' : null,
              ].filter(Boolean).join(' + ');
              return (
                <View key={item.key} style={styles.deviceCard}>
                  <NexusIllustration model={item.model} compact />
                  <View style={styles.deviceInfo}>
                    <View style={styles.sourcePill}>
                      <Text style={styles.sourceText}>Local Device · {sources || 'Searching'}</Text>
                    </View>
                    <Text style={styles.deviceName}>{item.displayName}</Text>
                    <Text style={styles.deviceMeta}>{item.verifiedDeviceId ?? 'Identity not verified'}</Text>
                    {item.model ? <Text style={styles.modelBadge}>{item.model}</Text> : null}
                  </View>
                  <Pressable
                    style={[styles.connectBtn, connectingKey !== null && styles.disabled]}
                    onPress={() => void handleConnect(item)}
                    disabled={connectingKey !== null}
                    accessibilityLabel={`Connect to ${item.displayName}`}
                  >
                    {isConnecting
                      ? <ActivityIndicator size="small" color={colors.accent} />
                      : <Text style={styles.connectIcon}>ⓘ</Text>}
                  </Pressable>
                </View>
              );
            })}
          </View>
        ) : (
          <View style={styles.emptyBox}>
            <Text style={styles.emptyText}>
              {discovery.status === 'scanning'
                ? 'Searching nearby for NEXUS…'
                : 'No nearby devices found. Check power and connection permissions.'}
            </Text>
          </View>
        )}

        <Pressable onPress={showTroubleshooting} style={styles.troubleshooting}>
          <Text style={styles.troubleshootingText}>Can’t Find Your Device?</Text>
        </Pressable>
      </ScrollView>
    </View>
  );
}

function createStyles(colors: ThemeColors) {
return StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background },
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 18, paddingTop: 10, paddingBottom: 8, gap: 12 },
  headerButton: { width: 34, height: 40, alignItems: 'center', justifyContent: 'center' },
  headerIcon: { color: colors.text, fontSize: 30, lineHeight: 34 },
  headerTitleWrap: { flex: 1 },
  eyebrow: { color: colors.textMuted, fontSize: 9, letterSpacing: 1.5, fontWeight: '700' },
  title: { color: colors.text, fontSize: 25, fontWeight: '600', marginTop: 2 },
  refreshBtn: { width: 42, height: 42, borderRadius: 22, backgroundColor: colors.accentFill, alignItems: 'center', justifyContent: 'center' },
  refreshBtnDisabled: { opacity: 0.6 },
  refreshText: { color: colors.accent, fontSize: 27, lineHeight: 31, fontWeight: '400' },
  scrollContent: { paddingHorizontal: 18, paddingBottom: 22, gap: 12 },
  hero: { alignItems: 'center', paddingTop: 5, paddingBottom: 6 },
  heroTitle: { color: colors.text, fontSize: 15, fontWeight: '600', marginTop: 2 },
  heroSubtitle: { color: colors.textMuted, fontSize: 11, textAlign: 'center', marginTop: 5 },
  sectionTitle: { color: colors.text, fontSize: 16, fontWeight: '600' },
  discoverHeading: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: 4 },
  discoverNote: { color: colors.textMuted, fontSize: 10 },
  cardList: { gap: 9 },
  deviceCard: { backgroundColor: colors.surface, borderRadius: 16, borderWidth: 1, borderColor: colors.surfaceBorder, padding: 12, flexDirection: 'row', alignItems: 'center', gap: 8 },
  deviceInfo: { flex: 1, gap: 4 },
  sourcePill: { alignSelf: 'flex-start', borderRadius: 10, backgroundColor: colors.accentFill, paddingHorizontal: 7, paddingVertical: 4 },
  sourceText: { color: colors.accent, fontSize: 9, fontWeight: '600' },
  deviceName: { color: colors.text, fontSize: 14, fontWeight: '600' },
  deviceMeta: { color: colors.textMuted, fontSize: 10 },
  modelBadge: { color: colors.accent, fontSize: 9, fontWeight: '700' },
  connectBtn: { width: 38, height: 38, borderRadius: 20, backgroundColor: colors.accentFill, alignItems: 'center', justifyContent: 'center' },
  connectIcon: { color: colors.accent, fontSize: 20, fontWeight: '600' },
  disabled: { opacity: 0.6 },
  emptyBox: { backgroundColor: colors.surface, borderColor: colors.surfaceBorder, borderWidth: 1, borderRadius: 16, padding: 16 },
  emptyText: { color: colors.textMuted, fontSize: 12, textAlign: 'center', lineHeight: 18 },
  troubleshooting: { alignSelf: 'center', padding: 10 },
  troubleshootingText: { color: colors.accent, fontSize: 12, fontWeight: '600' },
  notice: { backgroundColor: colors.surface, borderRadius: 14, padding: 12, borderWidth: 1, borderColor: colors.surfaceBorder, gap: 5 },
  noticeTitle: { color: colors.warn, fontWeight: '700', fontSize: 12 },
  noticeText: { color: colors.textMuted, fontSize: 11 },
  retryButton: { alignSelf: 'flex-start', paddingVertical: 5, paddingHorizontal: 8 },
  retryText: { color: colors.accent, fontSize: 11, fontWeight: '600' },
  errorBanner: { backgroundColor: colors.dangerFill, borderRadius: 12, padding: 11, flexDirection: 'row', alignItems: 'center', gap: 10 },
  errorText: { flex: 1, color: colors.text, fontSize: 11 },
  dismiss: { color: colors.textMuted, fontSize: 22 },
});
}
