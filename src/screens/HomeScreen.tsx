import React, { useEffect, useState } from 'react';
import {
  Pressable,
  ScrollView,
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
import {
  ExpressionName,
  FacePreset,
  GestureProfile,
  PersonalityId,
} from '../types/configuration';
import { colors } from '../theme/colors';

type Nav = NativeStackNavigationProp<RootStackParamList>;

const EXPRESSIONS: Array<{ id: ExpressionName; label: string }> = [
  { id: 'happy', label: 'Happy' },
  { id: 'calm', label: 'Calm' },
  { id: 'playful', label: 'Playful' },
  { id: 'sleepy', label: 'Sleepy' },
  { id: 'surprised', label: 'Surprised' },
  { id: 'sad', label: 'Sad' },
  { id: 'angry', label: 'Angry' },
  { id: 'thinking', label: 'Thinking' },
];

const PERSONALITIES: Array<{ id: PersonalityId; label: string }> = [
  { id: 'CALM', label: 'Calm' },
  { id: 'HAPPY', label: 'Happy' },
  { id: 'PLAYFUL', label: 'Playful' },
  { id: 'SLEEPY', label: 'Sleepy' },
];

const FACE_PRESETS: Array<{ id: FacePreset; label: string }> = [
  { id: 'NORMAL', label: 'Normal' },
  { id: 'CAT', label: 'Cat' },
  { id: 'TIGER', label: 'Tiger' },
  { id: 'PANDA', label: 'Panda' },
  { id: 'TIME', label: 'Clock' },
];

const BRIGHTNESS_LEVELS = [25, 50, 80, 100] as const;

const GESTURE_PROFILES: Array<{ id: GestureProfile; label: string }> = [
  { id: 'DEFAULT', label: 'Default' },
  { id: 'MEDIA', label: 'Media' },
  { id: 'MINIMAL', label: 'Minimal' },
  { id: 'OFF', label: 'Off' },
];

export default function HomeScreen() {
  const navigation = useNavigation<Nav>();
  const {
    hydrated,
    devices,
    connections,
    selectedDeviceId,
    pendingCommand,
    lastError,
    hydrate,
    reconnectDevice,
    disconnectDevice,
    setExpression,
    setPersonality,
    setFacePreset,
    sendInstantMessage,
    updateHardwareSettings,
    setGestureProfile,
    clearError,
  } = useDeviceStore();

  const [messageText, setMessageText] = useState('');

  useEffect(() => {
    void hydrate();
  }, [hydrate]);

  useEffect(() => {
    if (!hydrated || !selectedDeviceId) return;
    const snap = connections[selectedDeviceId];
    if (!snap) return;
    const status = snap.connection.status;
    if (
      !snap.explicitlyDisconnected &&
      status !== 'online' &&
      status !== 'connecting' &&
      status !== 'reconnecting'
    ) {
      void reconnectDevice(selectedDeviceId);
    }
  }, [hydrated, selectedDeviceId, connections, reconnectDevice]);

  const savedCount = Object.keys(devices).length;
  const activeDevice = selectedDeviceId ? devices[selectedDeviceId] ?? null : null;
  const activeSnap = selectedDeviceId ? connections[selectedDeviceId] : undefined;

  if (savedCount === 0 || !activeDevice) {
    return (
      <ScrollView style={styles.container} contentContainerStyle={styles.emptyContainer}>
        <Text style={styles.brandTitle}>NEXUS Companion</Text>
        <View style={styles.welcomeCard}>
          <Text style={styles.welcomeTitle}>Welcome to NEXUS</Text>
          <Text style={styles.welcomeBody}>
            Pair your ESP32-WROOM-DA companion over Bluetooth to control expressions, face
            presets, OLED messages, and touch settings.
          </Text>
          <Pressable
            style={styles.primaryBtn}
            onPress={() => navigation.navigate('ConnectCompanion')}
          >
            <Text style={styles.primaryBtnText}>Find & Connect NEXUS</Text>
          </Pressable>
        </View>
      </ScrollView>
    );
  }

  const connStatus = activeSnap?.connection.status ?? 'saved';
  const isOnline = connStatus === 'online';
  const isReconnecting = connStatus === 'reconnecting' || connStatus === 'connecting';
  const statusLabel = isOnline
    ? activeSnap?.connection.status === 'online'
      ? `Connected • ${activeSnap.connection.activeTransport.toUpperCase()}`
      : 'Connected'
    : isReconnecting
      ? 'Reconnecting…'
      : 'Offline';

  const cfg = activeDevice.cachedConfig;
  const currentExpression = cfg.expression;
  const currentPersonality = cfg.personalityId?.toUpperCase() ?? null;
  const currentPreset = cfg.facePreset;
  const currentAwake = cfg.awake ?? true;
  const currentBrightness = cfg.brightness ?? 80;
  const currentNightMode = cfg.nightMode ?? false;
  const currentGestureProfile = cfg.gestureProfile;

  function runAction(fn: () => Promise<void>) {
    clearError();
    void fn().catch(() => {
      // Surfaced via store.lastError
    });
  }

  function handleSendMessage() {
    clearError();
    void sendInstantMessage(messageText)
      .then(() => setMessageText(''))
      .catch(() => {
        // Surfaced via store.lastError
      });
  }

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      {/* Compact Connected Device Header Card */}
      <View style={styles.headerCard}>
        <View style={styles.headerTopRow}>
          <View style={styles.headerTitleWrap}>
            <Text style={styles.deviceName}>{activeDevice.displayName}</Text>
            <View
              style={[
                styles.statusPill,
                isOnline ? styles.statusOnline : isReconnecting ? styles.statusWarn : styles.statusOffline,
              ]}
            >
              <Text
                style={[
                  styles.statusPillText,
                  isOnline
                    ? styles.statusTextOnline
                    : isReconnecting
                      ? styles.statusTextWarn
                      : styles.statusTextOffline,
                ]}
              >
                {statusLabel}
              </Text>
            </View>
          </View>

          <Pressable
            style={styles.infoBtn}
            onPress={() =>
              navigation.navigate('DeviceDashboard', { deviceId: activeDevice.deviceId })
            }
          >
            <Text style={styles.infoBtnText}>Device Info</Text>
          </Pressable>
        </View>

        <View style={styles.headerActionsRow}>
          <Pressable
            style={styles.toggleConnBtn}
            onPress={() =>
              isOnline
                ? void disconnectDevice(activeDevice.deviceId)
                : void reconnectDevice(activeDevice.deviceId)
            }
          >
            <Text style={styles.toggleConnBtnText}>{isOnline ? 'Disconnect' : 'Reconnect'}</Text>
          </Pressable>
          <Pressable
            style={styles.addDeviceBtn}
            onPress={() => navigation.navigate('ConnectCompanion')}
          >
            <Text style={styles.addDeviceBtnText}>Switch / Add</Text>
          </Pressable>
        </View>
      </View>

      {lastError ? (
        <View style={styles.errorBanner}>
          <Text style={styles.errorBannerText}>{lastError}</Text>
        </View>
      ) : null}

      {/* Expressions Grid */}
      <View style={styles.card}>
        <Text style={styles.sectionTitle}>Expressions</Text>
        <View style={styles.grid}>
          {EXPRESSIONS.map((item) => {
            const active = currentExpression === item.id;
            return (
              <Pressable
                key={item.id}
                disabled={pendingCommand}
                onPress={() => runAction(() => setExpression(item.id))}
                style={[styles.gridBtn, active && styles.pillActive]}
              >
                <Text style={[styles.pillText, active && styles.pillTextActive]}>{item.label}</Text>
              </Pressable>
            );
          })}
        </View>
      </View>

      {/* Personality / Mood Selector */}
      <View style={styles.card}>
        <Text style={styles.sectionTitle}>Personality / Mood</Text>
        <View style={styles.pillRow}>
          {PERSONALITIES.map((item) => {
            const active = currentPersonality === item.id;
            return (
              <Pressable
                key={item.id}
                disabled={pendingCommand}
                onPress={() => runAction(() => setPersonality(item.id))}
                style={[styles.pill, active && styles.pillActive]}
              >
                <Text style={[styles.pillText, active && styles.pillTextActive]}>{item.label}</Text>
              </Pressable>
            );
          })}
        </View>
      </View>

      {/* Face Preset Selector */}
      <View style={styles.card}>
        <Text style={styles.sectionTitle}>Face Preset</Text>
        <View style={styles.pillRow}>
          {FACE_PRESETS.map((item) => {
            const active = currentPreset === item.id;
            return (
              <Pressable
                key={item.id}
                disabled={pendingCommand}
                onPress={() => runAction(() => setFacePreset(item.id))}
                style={[styles.pill, active && styles.pillActive]}
              >
                <Text style={[styles.pillText, active && styles.pillTextActive]}>{item.label}</Text>
              </Pressable>
            );
          })}
        </View>
      </View>

      {/* Send Message to OLED */}
      <View style={styles.card}>
        <Text style={styles.sectionTitle}>Send Message to OLED</Text>
        <View style={styles.messageRow}>
          <TextInput
            value={messageText}
            onChangeText={setMessageText}
            maxLength={64}
            placeholder="Scroll text on NEXUS OLED (max 64)…"
            placeholderTextColor={colors.textMuted}
            style={styles.messageInput}
          />
          <Pressable
            disabled={pendingCommand || !messageText.trim()}
            onPress={handleSendMessage}
            style={[
              styles.sendBtn,
              (pendingCommand || !messageText.trim()) && styles.btnDisabled,
            ]}
          >
            <Text style={styles.sendBtnText}>Send</Text>
          </Pressable>
        </View>
      </View>

      {/* Display & Touch Controls */}
      <View style={styles.card}>
        <Text style={styles.sectionTitle}>Display & Touch Controls</Text>

        <View style={styles.settingRow}>
          <Text style={styles.settingLabel}>OLED Screen Awake</Text>
          <Switch
            value={currentAwake}
            onValueChange={(awake) => runAction(() => updateHardwareSettings({ awake }))}
          />
        </View>

        <View style={styles.subBlock}>
          <Text style={styles.settingLabel}>Brightness</Text>
          <View style={styles.pillRow}>
            {BRIGHTNESS_LEVELS.map((level) => {
              const active = currentBrightness === level;
              return (
                <Pressable
                  key={level}
                  disabled={pendingCommand}
                  onPress={() => runAction(() => updateHardwareSettings({ brightness: level }))}
                  style={[styles.pill, active && styles.pillActive]}
                >
                  <Text style={[styles.pillText, active && styles.pillTextActive]}>{level}%</Text>
                </Pressable>
              );
            })}
          </View>
        </View>

        <View style={styles.settingRow}>
          <Text style={styles.settingLabel}>Night Mode</Text>
          <Switch
            value={currentNightMode}
            onValueChange={(nightMode) => runAction(() => updateHardwareSettings({ nightMode }))}
          />
        </View>

        <View style={styles.subBlock}>
          <Text style={styles.settingLabel}>Touch Gesture Profile</Text>
          <View style={styles.pillRow}>
            {GESTURE_PROFILES.map((item) => {
              const active = currentGestureProfile === item.id;
              return (
                <Pressable
                  key={item.id}
                  disabled={pendingCommand}
                  onPress={() => runAction(() => setGestureProfile(item.id))}
                  style={[styles.pill, active && styles.pillActive]}
                >
                  <Text style={[styles.pillText, active && styles.pillTextActive]}>
                    {item.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background },
  content: { padding: 16, gap: 14, paddingBottom: 36 },
  emptyContainer: { flexGrow: 1, padding: 24, justifyContent: 'center', gap: 20 },
  brandTitle: { fontSize: 24, fontWeight: '800', color: colors.text, textAlign: 'center' },
  welcomeCard: {
    backgroundColor: colors.surface,
    borderRadius: 22,
    padding: 24,
    gap: 14,
    borderWidth: 1,
    borderColor: colors.divider,
    alignItems: 'center',
  },
  welcomeTitle: { fontSize: 20, fontWeight: '700', color: colors.text },
  welcomeBody: { fontSize: 14, color: colors.textMuted, textAlign: 'center', lineHeight: 20 },
  primaryBtn: {
    marginTop: 4,
    backgroundColor: colors.accent,
    paddingHorizontal: 22,
    paddingVertical: 14,
    borderRadius: 14,
  },
  primaryBtnText: { color: colors.onAccent, fontSize: 15, fontWeight: '700' },

  headerCard: {
    backgroundColor: colors.surface,
    borderRadius: 20,
    padding: 16,
    gap: 12,
    borderWidth: 1,
    borderColor: colors.divider,
  },
  headerTopRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: 12,
  },
  headerTitleWrap: { flex: 1, gap: 6 },
  deviceName: { fontSize: 20, fontWeight: '800', color: colors.text },
  statusPill: {
    alignSelf: 'flex-start',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 10,
  },
  statusOnline: { backgroundColor: '#DCFCE7' },
  statusWarn: { backgroundColor: '#FEF3C7' },
  statusOffline: { backgroundColor: '#EFECE6' },
  statusPillText: { fontSize: 12, fontWeight: '700' },
  statusTextOnline: { color: colors.ok },
  statusTextWarn: { color: colors.warn },
  statusTextOffline: { color: colors.textMuted },
  infoBtn: {
    backgroundColor: colors.background,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10,
  },
  infoBtnText: { color: colors.accent, fontSize: 12, fontWeight: '700' },
  headerActionsRow: { flexDirection: 'row', gap: 10 },
  toggleConnBtn: {
    flex: 1,
    backgroundColor: colors.background,
    paddingVertical: 10,
    borderRadius: 12,
    alignItems: 'center',
  },
  toggleConnBtnText: { color: colors.text, fontSize: 13, fontWeight: '700' },
  addDeviceBtn: {
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 12,
    backgroundColor: colors.background,
    alignItems: 'center',
  },
  addDeviceBtnText: { color: colors.textMuted, fontSize: 13, fontWeight: '600' },

  errorBanner: {
    backgroundColor: '#2E161B',
    borderRadius: 12,
    padding: 12,
    borderWidth: 1,
    borderColor: colors.danger,
  },
  errorBannerText: { color: '#FFFFFF', fontSize: 12, fontWeight: '600' },

  card: {
    backgroundColor: colors.surface,
    borderRadius: 18,
    padding: 16,
    gap: 12,
    borderWidth: 1,
    borderColor: colors.divider,
  },
  sectionTitle: { fontSize: 15, fontWeight: '700', color: colors.text },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  gridBtn: {
    width: '23%',
    minWidth: 74,
    paddingVertical: 10,
    borderRadius: 12,
    backgroundColor: colors.background,
    alignItems: 'center',
  },
  pillRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  pill: {
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: 12,
    backgroundColor: colors.background,
  },
  pillActive: { backgroundColor: colors.accent },
  pillText: { color: colors.text, fontSize: 13, fontWeight: '600' },
  pillTextActive: { color: colors.onAccent },

  messageRow: { flexDirection: 'row', gap: 8, alignItems: 'center' },
  messageInput: {
    flex: 1,
    backgroundColor: colors.background,
    color: colors.text,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 13,
  },
  sendBtn: {
    backgroundColor: colors.accent,
    paddingHorizontal: 16,
    paddingVertical: 11,
    borderRadius: 12,
  },
  sendBtnText: { color: colors.onAccent, fontWeight: '700', fontSize: 13 },
  btnDisabled: { opacity: 0.5 },

  settingRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  subBlock: { gap: 8 },
  settingLabel: { color: colors.text, fontSize: 13, fontWeight: '600' },
});
