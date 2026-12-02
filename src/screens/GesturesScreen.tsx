import React, { useMemo } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useDeviceStore } from '../data/DeviceRepository';
import { ThemeColors, useAppTheme } from '../theme/ThemeProvider';

type GestureId = 'A_TAP' | 'B_TAP' | 'A_DOUBLE' | 'B_DOUBLE' | 'LONG_PRESS' | 'A_B' | 'B_A' | 'BOTH';

const GESTURES: Array<{ id: GestureId; label: string; icon: string }> = [
  { id: 'A_TAP', label: 'Single tap', icon: '●' },
  { id: 'A_DOUBLE', label: 'Double tap', icon: '◉' },
  { id: 'LONG_PRESS', label: 'Long press', icon: '◌' },
  { id: 'B_TAP', label: 'Single tap', icon: '●' },
  { id: 'B_DOUBLE', label: 'Double tap', icon: '◉' },
  { id: 'A_B', label: 'Pad A then B', icon: '↗' },
  { id: 'B_A', label: 'Pad B then A', icon: '↙' },
  { id: 'BOTH', label: 'Both pads', icon: '⊙' },
];
const ACTIONS = [
  { id: 'expression.random', label: 'Change expression' },
  { id: 'music.play_pause', label: 'Play / pause' },
  { id: 'music.next', label: 'Next track' },
  { id: 'music.prev', label: 'Previous track' },
  { id: 'volume.up', label: 'Volume up' },
  { id: 'volume.down', label: 'Volume down' },
  { id: 'settings.open', label: 'Open settings' },
];

export default function GesturesScreen() {
  const { colors } = useAppTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const selectedDeviceId = useDeviceStore((state) => state.selectedDeviceId);
  const device = useDeviceStore((state) =>
    selectedDeviceId ? state.devices[selectedDeviceId] ?? null : null,
  );
  const pendingCommand = useDeviceStore((state) => state.pendingCommand);
  const lastError = useDeviceStore((state) => state.lastError);
  const setGestureMapping = useDeviceStore((state) => state.setGestureMapping);
  const setGestureProfile = useDeviceStore((state) => state.setGestureProfile);
  const mapping = device?.cachedConfig.gestureMappings ?? {};
  const sensorCount = device?.capabilities.touchSensorCount ?? 0;
  const unavailable =
    !!device &&
    (device.capabilities.touch !== true ||
      sensorCount < 1 ||
      device.capabilities.gestures !== true);
  const supportsExpressions =
    !!device &&
    (device.capabilities.oled !== false || (device.features ?? []).includes('expressions'));
  const actions = ACTIONS.filter(({ id }) =>
    id.startsWith('music.') || id.startsWith('volume.')
      ? device?.capabilities.audio === true
      : id !== 'expression.random' || supportsExpressions,
  );
  const supported = device?.capabilities.supportedGestures;
  const visibleGestures = GESTURES.filter(({ id }) => {
    if (sensorCount === 1 && (id.startsWith('B_') || ['A_B', 'B_A', 'BOTH'].includes(id))) return false;
    return !supported || supported.includes(id);
  });

  function run(action: () => Promise<void>) {
    void action().catch(() => undefined);
  }

  function chooseMapping(id: GestureId) {
    Alert.alert('Gesture action', 'Choose what this gesture should do.', [
      ...actions.map((action) => ({
        text: action.label,
        onPress: () => run(() => setGestureMapping(id, action.id)),
      })),
      { text: 'Cancel', style: 'cancel' as const },
    ]);
  }

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
      <Text style={styles.title}>Gestures</Text>
      <Text style={styles.subtitle}>Touch controls · {device?.model ?? 'NEXUS device'}</Text>
      <View style={styles.hero}>
        <View style={styles.heroIcon}><Text style={styles.heroIconText}>⌁</Text></View>
        <Text style={styles.heroTitle}>Security &amp; Touch Controls</Text>
        <Text style={styles.heroDescription}>
          Your NEXUS touch controls are private and processed on-device.
        </Text>
        {device?.capabilities.gestures === true && !unavailable ? (
          <Pressable
            disabled={pendingCommand}
            onPress={() => run(() => setGestureProfile('DEFAULT'))}
            style={[styles.syncButton, pendingCommand && styles.disabled]}
          >
            <Text style={styles.syncButtonText}>{pendingCommand ? 'Syncing…' : 'Test Touch / Sync Gestures'}</Text>
          </Pressable>
        ) : null}
      </View>

      {device && !unavailable ? (
        <>
          {sensorCount > 0 ? (
            <View style={styles.groupCard}>
              <Text style={styles.groupTitle}>TOUCH PADS</Text>
              <PadRow label="Pad A" detail="Primary touch sensor" icon="A" color={colors.accent} />
              {sensorCount > 1 ? <PadRow label="Pad B" detail="Secondary touch sensor" icon="B" color={colors.blue} /> : null}
            </View>
          ) : null}
          <View style={styles.groupCard}>
            <Text style={styles.groupTitle}>GESTURE MAPPING</Text>
            {visibleGestures.map(({ id, label, icon }, index) => (
              <View key={id}>
                {index > 0 ? <View style={styles.divider} /> : null}
                <Pressable
                  accessibilityRole="button"
                  disabled={pendingCommand}
                  onPress={() => chooseMapping(id)}
                  style={styles.gestureRow}
                >
                  <View style={styles.rowIcon}><Text style={styles.rowIconText}>{icon}</Text></View>
                  <View style={styles.rowCopy}>
                    <Text style={styles.rowTitle}>{label}</Text>
                    <Text style={styles.rowSubtitle}>
                      {actions.find((action) => action.id === mapping[id])?.label ?? 'Choose an action'}
                    </Text>
                  </View>
                  <Text style={styles.chevron}>›</Text>
                </Pressable>
              </View>
            ))}
          </View>
        </>
      ) : (
        <View style={styles.groupCard}>
          <Text style={styles.rowTitle}>{device ? 'Touch controls unavailable' : 'No companion selected'}</Text>
          <Text style={styles.rowSubtitle}>
            {device ? 'This model does not report compatible touch sensors.' : 'Connect a NEXUS device to configure touch gestures.'}
          </Text>
        </View>
      )}
      {device?.cachedConfig.lastTouch ? (
        <Pressable
          style={styles.lastTouch}
          onPress={() => Alert.alert('Recent touch event', JSON.stringify(device.cachedConfig.lastTouch))}
        >
          <Text style={styles.rowTitle}>Last event detected</Text>
          <Text style={styles.rowSubtitle}>
            {device.cachedConfig.lastTouch.sensor ?? 'Touch'} · {device.cachedConfig.lastTouch.gesture ?? 'Gesture'}
            {' · '}
            {new Date(device.cachedConfig.lastTouch.receivedAt).toLocaleTimeString()}
          </Text>
        </Pressable>
      ) : null}
      {lastError ? <Text style={styles.error}>{lastError}</Text> : null}
    </ScrollView>
  );
}

function PadRow({ label, detail, icon, color }: { label: string; detail: string; icon: string; color: string }) {
  const { colors } = useAppTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  return (
    <View style={styles.padRow}>
      <View style={[styles.rowIcon, { backgroundColor: `${color}22` }]}>
        <Text style={[styles.rowIconText, { color }]}>{icon}</Text>
      </View>
      <View style={styles.rowCopy}>
        <Text style={styles.rowTitle}>{label}</Text>
        <Text style={styles.rowSubtitle}>{detail}</Text>
      </View>
      <Text style={styles.chevron}>›</Text>
    </View>
  );
}

function createStyles(colors: ThemeColors) {
return StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  content: { padding: 20, gap: 14, paddingBottom: 36 },
  title: { color: colors.text, fontSize: 26, fontWeight: '600' },
  subtitle: { color: colors.textMuted, fontSize: 13, marginTop: -8 },
  hero: { backgroundColor: colors.surface, borderRadius: 16, borderWidth: 1, borderColor: colors.surfaceBorder, padding: 17, gap: 10 },
  heroIcon: { width: 42, height: 42, borderRadius: 22, backgroundColor: colors.accentFill, alignItems: 'center', justifyContent: 'center' },
  heroIconText: { color: colors.accent, fontSize: 24 },
  heroTitle: { color: colors.text, fontSize: 16, fontWeight: '600' },
  heroDescription: { color: colors.textMuted, fontSize: 12, lineHeight: 18 },
  syncButton: { backgroundColor: colors.accentFill, borderColor: colors.accent, borderWidth: 1, borderRadius: 12, alignItems: 'center', padding: 12 },
  syncButtonText: { color: colors.accent, fontWeight: '700', fontSize: 13 },
  groupCard: { backgroundColor: colors.surface, borderRadius: 16, borderWidth: 1, borderColor: colors.surfaceBorder, paddingHorizontal: 15, paddingVertical: 13, gap: 10 },
  groupTitle: { color: colors.textMuted, fontSize: 10, fontWeight: '700', letterSpacing: 1.2, marginBottom: 2 },
  padRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 4 },
  gestureRow: { flexDirection: 'row', alignItems: 'center', gap: 11 },
  rowIcon: { width: 33, height: 33, borderRadius: 18, backgroundColor: colors.accentFill, alignItems: 'center', justifyContent: 'center' },
  rowIconText: { color: colors.accent, fontSize: 14, fontWeight: '700' },
  rowCopy: { flex: 1 },
  rowTitle: { color: colors.text, fontSize: 13, fontWeight: '600' },
  rowSubtitle: { color: colors.textMuted, fontSize: 11, marginTop: 3, textTransform: 'capitalize' },
  chevron: { color: colors.textMuted, fontSize: 22 },
  divider: { height: 1, backgroundColor: colors.divider, marginVertical: 8 },
  disabled: { opacity: 0.5 },
  lastTouch: { padding: 14, backgroundColor: colors.surface, borderRadius: 14, borderWidth: 1, borderColor: colors.surfaceBorder },
  error: { color: colors.danger, fontSize: 12 },
});
}
