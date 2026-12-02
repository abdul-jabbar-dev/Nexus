import React, { useMemo, useState } from 'react';
import {
  Alert,
  AppState,
  Pressable,
  ScrollView,
  Platform,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useDeviceStore } from '../data/DeviceRepository';
import { RootStackParamList } from '../navigation/types';
import { PreferredTransport } from '../types/connection';
import { ThemeColors, ThemeMode, useAppTheme } from '../theme/ThemeProvider';
import { isNotificationAccessEnabled, openNotificationAccessSettings } from '../native/PhoneNotificationBridge';

type Nav = NativeStackNavigationProp<RootStackParamList>;

export default function SettingsScreen() {
  const { colors, mode, setMode } = useAppTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const navigation = useNavigation<Nav>();
  const selectedDeviceId = useDeviceStore((state) => state.selectedDeviceId);
  const device = useDeviceStore((state) =>
    selectedDeviceId ? state.devices[selectedDeviceId] ?? null : null,
  );
  const connection = useDeviceStore((state) =>
    selectedDeviceId ? state.connections[selectedDeviceId] : undefined,
  );
  const pendingCommand = useDeviceStore((state) => state.pendingCommand);
  const phoneNotificationsEnabled = useDeviceStore((state) => state.phoneNotificationsEnabled);
  const setPhoneNotificationsEnabled = useDeviceStore((state) => state.setPhoneNotificationsEnabled);
  const sendInstantMessage = useDeviceStore((state) => state.sendInstantMessage);
  const setPreferredTransport = useDeviceStore((state) => state.setPreferredTransport);
  const saveWifiSettings = useDeviceStore((state) => state.saveWifiSettings);
  const updateHardwareSettings = useDeviceStore((state) => state.updateHardwareSettings);
  const factoryResetDevice = useDeviceStore((state) => state.factoryResetDevice);
  const clearError = useDeviceStore((state) => state.clearError);
  const [search, setSearch] = useState('');
  const [wifiExpanded, setWifiExpanded] = useState(false);
  const [wifiSsid, setWifiSsid] = useState('');
  const [wifiPassword, setWifiPassword] = useState('');
  const [brightness, setBrightness] = useState(80);
  const [nightMode, setNightMode] = useState(false);
  const [notificationAccessEnabled, setNotificationAccessEnabled] = useState(false);
  const transport: PreferredTransport = device?.preferredTransport ?? 'auto';
  const themeSearchMatches = !search.trim() ||
    ['theme', 'dark', 'light', 'system'].some((term) =>
      term.includes(search.trim().toLowerCase()) ||
      search.trim().toLowerCase().includes(term),
    );
  const notificationSearchMatches = !search.trim() ||
    ['notification', 'phone', 'message', 'nexus', 'ancs', 'alert', 'access'].some((term) =>
      term.includes(search.trim().toLowerCase()) ||
      search.trim().toLowerCase().includes(term),
    );
  const isDeviceConnected =
    connection?.bleState === 'connected' || connection?.lanState === 'connected';

  React.useEffect(() => {
    if (Platform.OS !== 'android') return;
    void isNotificationAccessEnabled().then(setNotificationAccessEnabled).catch(() => {
      setNotificationAccessEnabled(false);
    });
  }, []);

  React.useEffect(() => {
    if (Platform.OS !== 'android' || !phoneNotificationsEnabled) return;
    void isNotificationAccessEnabled().then(setNotificationAccessEnabled).catch(() => {
      setNotificationAccessEnabled(false);
    });
  }, [phoneNotificationsEnabled]);

  React.useEffect(() => {
    if (Platform.OS !== 'android') return;
    const subscription = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active') {
        void isNotificationAccessEnabled().then(setNotificationAccessEnabled).catch(() => {
          setNotificationAccessEnabled(false);
        });
      }
    });
    return () => subscription.remove();
  }, []);

  const groups = useMemo(() => {
    const source = [
      { title: 'CONNECTIVITY', items: [
        { id: 'wifi', label: 'Wi-Fi & LAN Provisioning', icon: '⌁', detail: device?.cachedConfig.wifiSsid ?? 'Configure local network', action: () => setWifiExpanded((open) => !open), visible: device?.capabilities.wifi !== false },
        { id: 'diagnostics', label: 'Connection Diagnostics', icon: '◉', detail: connection?.connection.status === 'online'
          ? `Connected · ${connection.connection.activeTransport === 'hybrid' ? 'BLE + LAN' : connection.connection.activeTransport.toUpperCase()}`
          : 'Offline · View signal and network details', action: () => device && navigation.navigate('DeviceDashboard', { deviceId: device.deviceId }), visible: true },
        { id: 'transport', label: 'Transport Mode', icon: '⇄', detail: `Current · ${transport.toUpperCase()}`, action: () => undefined, visible: true },
      ] },
      { title: 'DEVICE', items: [
        { id: 'display', label: 'OLED Brightness & Night Mode', icon: '◐', detail: 'Display preferences', action: () => undefined, visible: device?.capabilities.oled !== false },
        { id: 'system', label: 'System & Factory Reset', icon: '▣', detail: 'Erase device credentials and saved settings', action: confirmFactoryReset, visible: !!device },
      ] },
    ];
    const query = search.trim().toLowerCase();
    return source.map((group) => ({
      ...group,
      items: group.items.filter((item) => item.visible && (!query || `${item.label} ${item.detail}`.toLowerCase().includes(query))),
    })).filter((group) => group.items.length > 0);
  }, [connection, device, navigation, search, transport]);

  function run(action: () => Promise<void>) {
    clearError();
    void action().catch((error: unknown) =>
      Alert.alert('Action failed', error instanceof Error ? error.message : 'Please try again.'),
    );
  }

  function confirmFactoryReset() {
    if (!device) return;
    Alert.alert(
      'Factory reset this NEXUS?',
      'This resets the device and removes its saved credentials from this phone.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Reset Device',
          style: 'destructive',
          onPress: () => run(() => factoryResetDevice(device.deviceId)),
        },
      ],
    );
  }

  function saveWifi() {
    run(() => saveWifiSettings(wifiSsid, wifiPassword).then(() => setWifiPassword('')));
  }

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
      <View style={styles.titleRow}>
        <Pressable onPress={() => navigation.navigate('MainTabs')} style={styles.menuButton}>
          <Text style={styles.menuIcon}>≡</Text>
        </Pressable>
        <Text style={styles.title}>More</Text>
      </View>
      <TextInput
        value={search}
        onChangeText={setSearch}
        placeholder="⌕   Search settings"
        placeholderTextColor={colors.textMuted}
        style={styles.search}
      />

      <View style={styles.highlightRow}>
        {device?.capabilities.wifi !== false ? (
          <Pressable style={styles.highlightTile} onPress={() => setWifiExpanded((open) => !open)}>
            <Text style={styles.highlightLabel}>Wi-Fi{'\n'}Settings</Text>
            <View style={[styles.highlightIcon, { backgroundColor: colors.accent }]}>
              <Text style={styles.highlightIconText}>⌁</Text>
            </View>
          </Pressable>
        ) : null}
        <Pressable
          style={styles.highlightTile}
          onPress={() =>
            device && navigation.navigate('DeviceDashboard', { deviceId: device.deviceId })
          }
        >
          <Text style={styles.highlightLabel}>
            {device?.capabilities.audio ? 'Audio &\nBattery' : 'Device\nInfo'}
          </Text>
          <View style={[styles.highlightIcon, { backgroundColor: colors.blue }]}>
            <Text style={styles.highlightIconText}>▣</Text>
          </View>
        </Pressable>
      </View>

      {themeSearchMatches ? (
        <View style={styles.themeCard}>
          <View style={styles.themeHeading}>
            <Text style={styles.settingTitle}>Theme</Text>
            <Text style={styles.settingDetail}>Choose your appearance</Text>
          </View>
          <View style={styles.themeOptions}>
            {(['dark', 'light', 'system'] as const).map((value: ThemeMode) => (
              <Pressable
                key={value}
                accessibilityRole="button"
                accessibilityState={{ selected: mode === value }}
                onPress={() => setMode(value)}
                style={[styles.transportOption, mode === value && styles.transportOptionActive]}
              >
                <Text style={[styles.transportOptionText, mode === value && styles.activeText]}>
                  {value[0].toUpperCase() + value.slice(1)}
                </Text>
              </Pressable>
            ))}
          </View>
        </View>
      ) : null}

      {Platform.OS === 'android' && notificationSearchMatches ? (
        <View style={styles.themeCard}>
          <View style={styles.settingRow}>
            <View style={styles.settingCopy}>
              <Text style={styles.settingTitle}>Show Phone Notifications on NEXUS</Text>
              <Text style={styles.settingDetail}>
                {notificationAccessEnabled
                  ? 'Forward new phone notifications to the connected device.'
                  : 'Enable Notification Access to forward new notifications.'}
              </Text>
            </View>
            <Switch
              value={phoneNotificationsEnabled}
              onValueChange={(enabled) => {
                void setPhoneNotificationsEnabled(enabled).then(async () => {
                  if (enabled && !notificationAccessEnabled) {
                    await openNotificationAccessSettings();
                  }
                }).catch((error: unknown) => {
                  Alert.alert(
                    'Notification access',
                    error instanceof Error ? error.message : 'Could not open notification settings.',
                  );
                });
              }}
              trackColor={{ false: colors.divider, true: colors.accentFill }}
              thumbColor={phoneNotificationsEnabled ? colors.accent : colors.textMuted}
            />
          </View>
          <Pressable
            onPress={() => void openNotificationAccessSettings().catch((error: unknown) =>
              Alert.alert('Notification access', error instanceof Error ? error.message : 'Could not open settings.'),
            )}
            style={styles.saveButton}
          >
            <Text style={styles.saveButtonText}>
              {notificationAccessEnabled ? 'Notification Access · Enabled' : 'Open Notification Access'}
            </Text>
          </Pressable>
        </View>
      ) : null}

      {Platform.OS === 'ios' && notificationSearchMatches ? (
        <View style={styles.themeCard}>
          <Text style={styles.settingTitle}>iPhone Notifications</Text>
          <Text style={styles.settingDetail}>
            Supported iOS app alerts can reach NEXUS through BLE ANCS when the device firmware supports it.
            This app cannot read Notification Center directly.
          </Text>
          <Pressable
            accessibilityRole="button"
            disabled={!isDeviceConnected || pendingCommand}
            onPress={() => run(() => sendInstantMessage('NEXUS test alert'))}
            style={[
              styles.saveButton,
              (!isDeviceConnected || pendingCommand) && styles.disabledButton,
            ]}
          >
            <Text style={styles.saveButtonText}>
              {pendingCommand ? 'Sending…' : 'Send Test Alert to NEXUS'}
            </Text>
          </Pressable>
          {!isDeviceConnected ? (
            <Text style={styles.settingDetail}>Connect to NEXUS to send a test alert.</Text>
          ) : null}
        </View>
      ) : null}

      {groups.map((group) => (
        <View key={group.title} style={styles.groupCard}>
          {group.items.map((item, index) => (
            <View key={item.id}>
              {index > 0 ? <View style={styles.divider} /> : null}
              <Pressable
                onPress={() => {
                  if (item.id === 'transport' || item.id === 'display') return;
                  item.action();
                }}
                style={styles.settingRow}
              >
                <View style={[styles.settingIcon, { backgroundColor: `${iconColor(item.id, colors)}22` }]}>
                  <Text style={[styles.settingIconText, { color: iconColor(item.id, colors) }]}>{item.icon}</Text>
                </View>
                <View style={styles.settingCopy}>
                  <Text style={styles.settingTitle}>{item.label}</Text>
                  <Text style={styles.settingDetail}>{item.detail}</Text>
                </View>
                {item.id === 'display' && device ? (
                  <Switch
                    value={nightMode}
                    onValueChange={(value) => {
                      setNightMode(value);
                      run(() => updateHardwareSettings({ nightMode: value, brightness }));
                    }}
                    trackColor={{ false: colors.divider, true: colors.accentFill }}
                    thumbColor={nightMode ? colors.accent : colors.textMuted}
                  />
                ) : <Text style={styles.chevron}>›</Text>}
              </Pressable>
              {item.id === 'transport' && device ? (
                <View style={styles.transportOptions}>
                  {(['auto', 'ble', 'lan'] as const).map((value) => (
                    <Pressable
                      key={value}
                      onPress={() => run(() => setPreferredTransport(device.deviceId, value))}
                      style={[styles.transportOption, transport === value && styles.transportOptionActive]}
                    >
                      <Text style={[styles.transportOptionText, transport === value && styles.activeText]}>
                        {value.toUpperCase()}
                      </Text>
                    </Pressable>
                  ))}
                </View>
              ) : null}
              {item.id === 'display' && device ? (
                <View style={styles.displaySettings}>
                  <Text style={styles.settingDetail}>Brightness · {brightness}%</Text>
                  <View style={styles.brightnessRow}>
                    {[25, 50, 80, 100].map((value) => (
                      <Pressable
                        key={value}
                        onPress={() => {
                          setBrightness(value);
                          run(() => updateHardwareSettings({ brightness: value, nightMode }));
                        }}
                        style={[styles.transportOption, brightness === value && styles.transportOptionActive]}
                      >
                        <Text style={[styles.transportOptionText, brightness === value && styles.activeText]}>{value}%</Text>
                      </Pressable>
                    ))}
                  </View>
                </View>
              ) : null}
              {item.id === 'wifi' && wifiExpanded ? (
                <View style={styles.wifiForm}>
                  <TextInput
                    value={wifiSsid}
                    onChangeText={setWifiSsid}
                    placeholder="Wi-Fi network name"
                    placeholderTextColor={colors.textMuted}
                    autoCapitalize="none"
                    style={styles.input}
                  />
                  <TextInput
                    value={wifiPassword}
                    onChangeText={setWifiPassword}
                    placeholder="Wi-Fi password"
                    placeholderTextColor={colors.textMuted}
                    secureTextEntry
                    autoCapitalize="none"
                    style={styles.input}
                  />
                  <Text style={styles.settingDetail}>Device IP · {device?.lanMetadata?.ip ?? 'Not available'}</Text>
                  <Pressable disabled={pendingCommand || !wifiSsid.trim()} onPress={saveWifi} style={styles.saveButton}>
                    <Text style={styles.saveButtonText}>{pendingCommand ? 'Saving…' : 'Save Wi-Fi'}</Text>
                  </Pressable>
                </View>
              ) : null}
            </View>
          ))}
        </View>
      ))}
      {!device ? <Text style={styles.emptyText}>Connect a NEXUS device to view device settings.</Text> : null}
    </ScrollView>
  );
}

function iconColor(id: string, colors: ThemeColors): string {
  if (id === 'system') return colors.blue;
  if (id === 'display') return colors.warn;
  if (id === 'diagnostics') return colors.ok;
  return colors.accent;
}

function createStyles(colors: ThemeColors) {
return StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  content: { padding: 20, gap: 14, paddingBottom: 36 },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  menuButton: { width: 30, height: 36, justifyContent: 'center' },
  menuIcon: { color: colors.text, fontSize: 26 },
  title: { color: colors.text, fontSize: 25, fontWeight: '600' },
  search: { backgroundColor: colors.elevated, borderRadius: 22, paddingHorizontal: 16, paddingVertical: 12, color: colors.text, fontSize: 13 },
  highlightRow: { flexDirection: 'row', gap: 12 },
  highlightTile: { backgroundColor: colors.surface, borderRadius: 15, padding: 14, minHeight: 82, flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', borderWidth: 1, borderColor: colors.surfaceBorder },
  highlightLabel: { color: colors.text, fontSize: 13, fontWeight: '500', lineHeight: 18 },
  highlightIcon: { width: 38, height: 38, borderRadius: 21, alignItems: 'center', justifyContent: 'center' },
  highlightIconText: { color: colors.background, fontSize: 20, fontWeight: '700' },
  themeCard: { backgroundColor: colors.surface, borderRadius: 16, padding: 14, gap: 12, borderWidth: 1, borderColor: colors.surfaceBorder },
  themeHeading: { gap: 4 },
  themeOptions: { flexDirection: 'row', gap: 8 },
  groupCard: { backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.surfaceBorder, borderRadius: 16, paddingHorizontal: 14 },
  settingRow: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 64 },
  settingIcon: { width: 34, height: 34, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  settingIconText: { fontSize: 16, fontWeight: '700' },
  settingCopy: { flex: 1 },
  settingTitle: { color: colors.text, fontSize: 13, fontWeight: '600' },
  settingDetail: { color: colors.textMuted, fontSize: 11, marginTop: 4 },
  chevron: { color: colors.textMuted, fontSize: 22 },
  divider: { height: 1, backgroundColor: colors.divider, marginLeft: 46 },
  transportOptions: { flexDirection: 'row', gap: 7, marginLeft: 46, marginBottom: 12 },
  transportOption: { backgroundColor: colors.elevated, borderRadius: 8, paddingVertical: 7, paddingHorizontal: 11 },
  transportOptionActive: { backgroundColor: colors.accentFill, borderColor: colors.accent, borderWidth: 1 },
  transportOptionText: { color: colors.textMuted, fontSize: 10, fontWeight: '700' },
  activeText: { color: colors.accent },
  displaySettings: { marginLeft: 46, marginBottom: 12, gap: 8 },
  brightnessRow: { flexDirection: 'row', gap: 7 },
  wifiForm: { marginLeft: 46, marginBottom: 14, gap: 9 },
  input: { backgroundColor: colors.elevated, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10, color: colors.text, fontSize: 12 },
  saveButton: { backgroundColor: colors.accentFill, borderRadius: 10, paddingVertical: 11, alignItems: 'center' },
  disabledButton: { opacity: 0.45 },
  saveButtonText: { color: colors.accent, fontWeight: '700', fontSize: 12 },
  emptyText: { color: colors.textMuted, textAlign: 'center', padding: 20 },
  footerStatus: { color: colors.textMuted, fontSize: 11, textAlign: 'center' },
});
}
