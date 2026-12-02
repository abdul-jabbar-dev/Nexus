import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { CompositeNavigationProp, useNavigation } from '@react-navigation/native';
import { BottomTabNavigationProp } from '@react-navigation/bottom-tabs';
import { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useShallow } from 'zustand/react/shallow';
import { useDeviceStore } from '../data/DeviceRepository';
import { NexusIllustration } from '../components/NexusIllustration';
import { MainTabParamList, RootStackParamList } from '../navigation/types';
import { ExpressionName } from '../types/configuration';
import { ThemeColors, useAppTheme } from '../theme/ThemeProvider';

type Nav = CompositeNavigationProp<
  BottomTabNavigationProp<MainTabParamList>,
  NativeStackNavigationProp<RootStackParamList>
>;

const QUICK_EXPRESSIONS: ExpressionName[] = ['happy', 'calm', 'playful', 'sleepy'];

export default function HomeScreen() {
  const navigation = useNavigation<Nav>();
  const { colors } = useAppTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const selectedDeviceId = useDeviceStore((state) => state.selectedDeviceId);
  const activeDevice = useDeviceStore((state) =>
    selectedDeviceId ? state.devices[selectedDeviceId] ?? null : null,
  );
  const activeSnap = useDeviceStore((state) =>
    selectedDeviceId ? state.connections[selectedDeviceId] : undefined,
  );
  const hydrated = useDeviceStore((state) => state.hydrated);
  const pendingCommand = useDeviceStore((state) => state.pendingCommand);
  const lastError = useDeviceStore((state) => state.lastError);
  const lanSetupHint = useDeviceStore((state) => state.lanSetupHint);
  const selectDevice = useDeviceStore((state) => state.selectDevice);
  const hydrate = useDeviceStore((state) => state.hydrate);
  const reconnectDevice = useDeviceStore((state) => state.reconnectDevice);
  const disconnectDevice = useDeviceStore((state) => state.disconnectDevice);
  const setExpression = useDeviceStore((state) => state.setExpression);
  const saveWifiSettings = useDeviceStore((state) => state.saveWifiSettings);
  const controlAudio = useDeviceStore((state) => state.controlAudio);
  const clearError = useDeviceStore((state) => state.clearError);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [setupOpen, setSetupOpen] = useState(true);
  const [wifiSsid, setWifiSsid] = useState('');
  const [wifiPassword, setWifiPassword] = useState('');
  const autoConnectAttempts = useRef(new Set<string>());

  useEffect(() => {
    void hydrate();
  }, [hydrate]);

  useEffect(() => {
    setWifiSsid(activeDevice?.cachedConfig.wifiSsid ?? '');
    setWifiPassword('');
  }, [activeDevice?.deviceId, activeDevice?.cachedConfig.wifiSsid]);

  useEffect(() => {
    if (!hydrated || !selectedDeviceId) return;
    const snapshot = activeSnap;
    if (!snapshot) return;
    const status = snapshot.connection.status;
    if (
      !snapshot.explicitlyDisconnected &&
      !autoConnectAttempts.current.has(selectedDeviceId) &&
      status !== 'online' &&
      status !== 'connecting' &&
      status !== 'reconnecting'
    ) {
      autoConnectAttempts.current.add(selectedDeviceId);
      void reconnectDevice(selectedDeviceId);
    }
  }, [hydrated, selectedDeviceId, activeSnap, reconnectDevice]);

  const canControlExpressions =
    !!activeDevice &&
    (activeDevice.capabilities.oled !== false ||
      (activeDevice.features ?? []).includes('expressions'));
  const isOnline = activeSnap?.connection.status === 'online';
  const bothConnected =
    activeSnap?.bleState === 'connected' && activeSnap.lanState === 'connected';
  const transportLabel = bothConnected
    ? 'BLE + LAN'
    : activeSnap?.bleState === 'connected'
      ? 'BLE'
      : activeSnap?.lanState === 'connected'
        ? 'LAN'
        : 'Offline';

  function run(action: () => Promise<void>) {
    clearError();
    void action().catch(() => undefined);
  }

  function saveWifi() {
    run(() => saveWifiSettings(wifiSsid, wifiPassword).then(() => setWifiPassword('')));
  }

  if (!activeDevice) {
    return (
      <View style={styles.empty}>
        <Text style={styles.brand}>NEXUS COMPANION</Text>
        <NexusIllustration />
        <Text style={styles.emptyTitle}>Your companion, connected.</Text>
        <Text style={styles.muted}>Add a NEXUS device to get started.</Text>
        <Pressable style={styles.primaryButton} onPress={() => navigation.navigate('ConnectCompanion')}>
          <Text style={styles.primaryButtonText}>＋  Add Device</Text>
        </Pressable>
      </View>
    );
  }

  const config = activeDevice.cachedConfig;
  const firmwareShort = activeDevice.firmwareVersion
    ? `v${activeDevice.firmwareVersion}`
    : 'Firmware unavailable';
  const sensorCount = activeDevice.capabilities.touchSensorCount;

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
      <View style={styles.topBar}>
        <Pressable
          accessibilityLabel="Switch device"
          onPress={() => setDrawerOpen((open) => !open)}
          style={styles.iconButton}
        >
          <Text style={styles.topIcon}>≡</Text>
        </Pressable>
        <Pressable
          accessibilityLabel="Add or discover a device"
          onPress={() => navigation.navigate('ConnectCompanion')}
          style={styles.iconButton}
        >
          <Text style={styles.topIcon}>＋</Text>
        </Pressable>
      </View>

      {drawerOpen ? (
        <DeviceDrawer
          selectedDeviceId={activeDevice.deviceId}
          styles={styles}
          onSelect={(deviceId) => run(async () => {
            await selectDevice(deviceId);
            setDrawerOpen(false);
          })}
        />
      ) : null}

      <Text style={styles.title}>{activeDevice.displayName}</Text>
      <View style={styles.modelRow}>
        <Pressable onPress={() => navigation.navigate('DeviceDashboard', { deviceId: activeDevice.deviceId })}>
          <Text style={styles.infoLink}>Device info ›</Text>
        </Pressable>
      </View>

      <NexusIllustration />
      <View style={styles.statusLine}>
        <View style={[styles.statusDot, isOnline ? styles.onlineDot : styles.offlineDot]} />
        <Text style={styles.statusText}>
          {isOnline ? `Connected · ${transportLabel}` : 'Offline'}
        </Text>
      </View>
      <View style={styles.transportLine}>
        <Pressable
          onPress={() =>
            run(() =>
              isOnline
                ? disconnectDevice(activeDevice.deviceId)
                : reconnectDevice(activeDevice.deviceId),
            )
          }
        >
          <Text style={styles.linkText}>{isOnline ? 'Disconnect' : 'Reconnect'}</Text>
        </Pressable>
      </View>

      <View style={styles.metricGrid}>
        <MetricTile
          icon="◉"
          title="Connection Status"
          subtitle={isOnline ? `Online · ${transportLabel}` : 'Tap to reconnect'}
          tint={colors.ok}
          onPress={() =>
            navigation.navigate('DeviceDashboard', { deviceId: activeDevice.deviceId })
          }
        />
        <MetricTile
          icon="♡"
          title="Active Mood"
          subtitle={`${config.expression ?? 'Awaiting live state'}${config.personalityId ? ` · ${config.personalityId.toLowerCase()}` : ''}`}
          tint={colors.accent}
          onPress={() => navigation.navigate('Pet')}
        />
        {activeDevice.capabilities.wifi !== false ? (
          <MetricTile
            icon="⌁"
            title="Wi-Fi & LAN"
            subtitle={
              config.wifiConnected === null
                ? 'Status unavailable'
                : config.wifiConnected
                  ? config.wifiSsid ?? 'Connected'
                  : 'Tap to setup'
            }
            tint={colors.blue}
            onPress={() => setSetupOpen(true)}
          />
        ) : null}
        <MetricTile
          icon="▣"
          title="Device Telemetry"
          subtitle={
            activeDevice.capabilities.battery === true
              ? config.batteryPct === null ? 'Battery unavailable' : `Battery ${config.batteryPct}%`
              : `${firmwareShort} · ${sensorCount ?? '—'} ${sensorCount === 1 ? 'Pad' : 'Pads'}`
          }
          tint={colors.accent}
          onPress={() => navigation.navigate('DeviceDashboard', { deviceId: activeDevice.deviceId })}
        />
      </View>

      {activeDevice.capabilities.wifi !== false ? (
        <View style={styles.card}>
          <Pressable style={styles.cardHeading} onPress={() => setSetupOpen((open) => !open)}>
            <View>
              <Text style={styles.cardTitle}>Wi-Fi &amp; LAN Setup</Text>
              <Text style={styles.mutedSmall}>
                {config.wifiConnected === null
                  ? 'Wi-Fi status unavailable'
                  : config.wifiConnected
                    ? `Connected · ${config.wifiSsid ?? 'Wi-Fi'}`
                    : 'Provision your device'}
              </Text>
            </View>
            <Text style={styles.chevron}>{setupOpen ? '⌃' : '›'}</Text>
          </Pressable>
          {setupOpen ? (
            <View style={styles.setupBody}>
              <TextInput
                value={wifiSsid}
                onChangeText={setWifiSsid}
                autoCapitalize="none"
                autoCorrect={false}
                maxLength={32}
                placeholder="Wi-Fi network name"
                placeholderTextColor={colors.textMuted}
                style={styles.input}
              />
              <TextInput
                value={wifiPassword}
                onChangeText={setWifiPassword}
                autoCapitalize="none"
                autoCorrect={false}
                secureTextEntry
                maxLength={64}
                placeholder="Wi-Fi password"
                placeholderTextColor={colors.textMuted}
                style={styles.input}
              />
              <Text style={styles.mutedSmall}>
                Device IP · {
                  config.wifiConnected === false
                    ? 'Not connected'
                    : config.ipAddress ?? activeDevice.lanMetadata?.ip ?? 'Not available'
                }
              </Text>
              {lanSetupHint ? <Text style={styles.hint}>{lanSetupHint}</Text> : null}
              <Pressable
                disabled={pendingCommand || activeSnap?.bleState !== 'connected' || !wifiSsid.trim()}
                onPress={saveWifi}
                style={[styles.primaryButton, (pendingCommand || activeSnap?.bleState !== 'connected' || !wifiSsid.trim()) && styles.disabled]}
              >
                <Text style={styles.primaryButtonText}>{pendingCommand ? 'Saving…' : 'Save Wi-Fi'}</Text>
              </Pressable>
            </View>
          ) : null}
        </View>
      ) : null}

      {canControlExpressions ? (
        <View style={styles.card}>
          <View style={styles.cardHeading}>
            <Text style={styles.cardTitle}>Quick Expressions</Text>
            <Pressable onPress={() => navigation.navigate('Pet')}>
              <Text style={styles.linkText}>See all ›</Text>
            </Pressable>
          </View>
          <View style={styles.expressionRow}>
            {QUICK_EXPRESSIONS.map((expression) => (
              <Pressable
                key={expression}
                disabled={pendingCommand}
                onPress={() => run(() => setExpression(expression))}
                style={[
                  styles.expressionChip,
                  config.expression === expression && styles.expressionChipActive,
                ]}
              >
                <Text style={[styles.expressionText, config.expression === expression && styles.activeText]}>
                  {expression}
                </Text>
              </Pressable>
            ))}
          </View>
        </View>
      ) : null}

      {activeDevice.capabilities.audio === true ? (
        <View style={styles.card}>
          <Text style={styles.cardTitle}>Audio Controls</Text>
          <View style={styles.expressionRow}>
            {([
              ['previous', '‹‹'],
              ['play_pause', 'Play / Pause'],
              ['next', '››'],
            ] as const).map(([action, label]) => (
              <Pressable key={action} onPress={() => run(() => controlAudio(action))} style={styles.expressionChip}>
                <Text style={styles.expressionText}>{label}</Text>
              </Pressable>
            ))}
          </View>
        </View>
      ) : null}

      {lastError ? (
        <Pressable onPress={clearError} style={styles.errorBanner}>
          <Text style={styles.errorText}>{lastError}</Text>
          <Text style={styles.dismiss}>×</Text>
        </Pressable>
      ) : null}
    </ScrollView>
  );
}

function MetricTile({
  icon,
  title,
  subtitle,
  tint,
  onPress,
}: {
  icon: string;
  title: string;
  subtitle: string;
  tint: string;
  onPress: () => void;
}) {
  const { colors } = useAppTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  return (
    <Pressable onPress={onPress} style={styles.metricTile}>
      <View style={[styles.metricIcon, { backgroundColor: `${tint}22` }]}>
        <Text style={[styles.metricIconText, { color: tint }]}>{icon}</Text>
      </View>
      <Text style={styles.metricChevron}>›</Text>
      <Text style={styles.metricTitle}>{title}</Text>
      <Text numberOfLines={1} style={styles.metricSubtitle}>{subtitle}</Text>
    </Pressable>
  );
}

function DeviceDrawer({
  selectedDeviceId,
  styles,
  onSelect,
}: {
  selectedDeviceId: string;
  styles: ReturnType<typeof createStyles>;
  onSelect: (deviceId: string) => void;
}) {
  const devices = useDeviceStore(useShallow((state) => Object.values(state.devices)));
  return (
    <View style={styles.drawer}>
      <Text style={styles.drawerTitle}>My Devices</Text>
      {devices.map((device) => (
        <Pressable
          key={device.deviceId}
          onPress={() => onSelect(device.deviceId)}
          style={[styles.drawerItem, device.deviceId === selectedDeviceId && styles.selectedDrawerItem]}
        >
          <Text style={styles.drawerName}>{device.displayName}</Text>
          <Text style={styles.mutedSmall}>{device.model ?? device.deviceId}</Text>
        </Pressable>
      ))}
    </View>
  );
}

function createStyles(colors: ThemeColors) {
return StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  content: { paddingHorizontal: 20, paddingTop: 10, paddingBottom: 36, gap: 12 },
  empty: { flex: 1, backgroundColor: colors.background, alignItems: 'center', justifyContent: 'center', padding: 24, gap: 12 },
  brand: { color: colors.accent, fontSize: 11, letterSpacing: 2, fontWeight: '700' },
  emptyTitle: { color: colors.text, fontSize: 20, fontWeight: '600' },
  muted: { color: colors.textMuted, fontSize: 14 },
  mutedSmall: { color: colors.textMuted, fontSize: 12 },
  topBar: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', height: 40 },
  iconButton: { width: 40, height: 40, justifyContent: 'center' },
  topIcon: { color: colors.text, fontSize: 28, lineHeight: 32 },
  drawer: { backgroundColor: colors.surface, borderRadius: 16, padding: 12, borderWidth: 1, borderColor: colors.surfaceBorder, gap: 6 },
  drawerTitle: { color: colors.textMuted, fontSize: 12, fontWeight: '700', marginBottom: 4 },
  drawerItem: { padding: 10, borderRadius: 10 },
  selectedDrawerItem: { backgroundColor: colors.accentFill },
  drawerName: { color: colors.text, fontSize: 14, fontWeight: '600' },
  title: { color: colors.text, fontSize: 25, fontWeight: '600', letterSpacing: 0.1 },
  modelRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  infoLink: { color: colors.textMuted, fontSize: 12 },
  statusLine: { alignSelf: 'center', flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: -4 },
  statusDot: { width: 7, height: 7, borderRadius: 4 },
  onlineDot: { backgroundColor: colors.ok },
  offlineDot: { backgroundColor: colors.danger },
  statusText: { color: colors.text, fontSize: 14, fontWeight: '500' },
  transportLine: { flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: 10, marginTop: -5 },
  transportText: { color: colors.textMuted, fontSize: 11 },
  linkText: { color: colors.accent, fontSize: 12, fontWeight: '600' },
  metricGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  metricTile: { width: '48%', minHeight: 122, flexGrow: 1, backgroundColor: colors.surface, borderColor: colors.surfaceBorder, borderWidth: 1, borderRadius: 16, padding: 13, justifyContent: 'space-between' },
  metricIcon: { width: 31, height: 31, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  metricIconText: { fontSize: 16, fontWeight: '700' },
  metricChevron: { position: 'absolute', top: 12, right: 14, color: colors.textMuted, fontSize: 22 },
  metricTitle: { color: colors.text, fontSize: 13, fontWeight: '600', marginTop: 8 },
  metricSubtitle: { color: colors.textMuted, fontSize: 11 },
  card: { backgroundColor: colors.surface, borderRadius: 16, borderWidth: 1, borderColor: colors.surfaceBorder, padding: 15, gap: 13 },
  cardHeading: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  cardTitle: { color: colors.text, fontSize: 15, fontWeight: '600' },
  chevron: { color: colors.textMuted, fontSize: 21 },
  setupBody: { gap: 10 },
  input: { color: colors.text, backgroundColor: colors.elevated, borderRadius: 11, paddingHorizontal: 13, paddingVertical: 11, fontSize: 13 },
  hint: { color: colors.textMuted, fontSize: 12 },
  primaryButton: { backgroundColor: colors.accentFill, borderWidth: 1, borderColor: colors.accent, borderRadius: 12, paddingVertical: 12, alignItems: 'center' },
  primaryButtonText: { color: colors.accent, fontSize: 14, fontWeight: '700' },
  disabled: { opacity: 0.45 },
  expressionRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  expressionChip: { paddingHorizontal: 13, paddingVertical: 9, borderRadius: 12, backgroundColor: colors.elevated, borderWidth: 1, borderColor: colors.surfaceBorder },
  expressionChipActive: { backgroundColor: colors.accentFill, borderColor: colors.accent },
  expressionText: { color: colors.textMuted, fontSize: 12, fontWeight: '600', textTransform: 'capitalize' },
  activeText: { color: colors.accent },
  errorBanner: { flexDirection: 'row', alignItems: 'center', backgroundColor: colors.dangerFill, borderRadius: 12, padding: 12, gap: 10 },
  errorText: { color: colors.danger, flex: 1, fontSize: 12 },
  dismiss: { color: colors.text, fontSize: 22 },
});
}
