import React from 'react';
import { View, Text, StyleSheet, Pressable, ScrollView } from 'react-native';
import { useDeviceStore } from '../data/DeviceRepository';
import { colors } from '../theme/colors';

type GestureId = 'A_TAP' | 'B_TAP' | 'A_DOUBLE' | 'B_DOUBLE' | 'LONG_PRESS' | 'A_B' | 'B_A' | 'BOTH';

const GESTURES: { id: GestureId; label: string }[] = [
  { id: 'A_TAP', label: 'Sensor A — tap' },
  { id: 'B_TAP', label: 'Sensor B — tap' },
  { id: 'A_DOUBLE', label: 'Sensor A — double tap' },
  { id: 'B_DOUBLE', label: 'Sensor B — double tap' },
  { id: 'LONG_PRESS', label: 'Long press (either)' },
  { id: 'A_B', label: 'A then B' },
  { id: 'B_A', label: 'B then A' },
  { id: 'BOTH', label: 'Both at once' },
];

const ACTIONS = [
  { id: 'expression.random', label: 'Change expression' },
  { id: 'music.play_pause', label: 'Play / pause music' },
  { id: 'music.next', label: 'Next track' },
  { id: 'music.prev', label: 'Previous track' },
  { id: 'volume.up', label: 'Volume up' },
  { id: 'volume.down', label: 'Volume down' },
  { id: 'settings.open', label: 'Open settings' },
];

export default function GesturesScreen() {
  const {
    devices,
    selectedDeviceId,
    pendingCommand,
    lastError,
    setGestureMapping,
  } = useDeviceStore();

  const activeDevice = selectedDeviceId ? devices[selectedDeviceId] : null;
  const mapping = activeDevice?.cachedConfig.gestureMappings ?? {};

  async function assign(gesture: GestureId, action: string) {
    try {
      await setGestureMapping(gesture, action);
    } catch {
      // Surfaced via lastError
    }
  }

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      {!activeDevice ? (
        <Text style={styles.notice}>
          No active NEXUS device selected. Connect a device to configure physical touch gestures.
        </Text>
      ) : null}
      {lastError ? <Text style={styles.errorText}>{lastError}</Text> : null}

      {GESTURES.map(({ id, label }) => (
        <View key={id} style={styles.row}>
          <Text style={styles.gestureLabel}>{label}</Text>
          <View style={styles.actionWrap}>
            {ACTIONS.map((a) => (
              <Pressable
                key={a.id}
                disabled={!activeDevice || pendingCommand}
                onPress={() => void assign(id, a.id)}
                style={[
                  styles.actionChip,
                  mapping[id] === a.id && styles.actionChipActive,
                  (!activeDevice || pendingCommand) && styles.actionChipDisabled,
                ]}
              >
                <Text
                  style={[
                    styles.actionChipText,
                    mapping[id] === a.id && styles.actionChipTextActive,
                  ]}
                >
                  {a.label}
                </Text>
              </Pressable>
            ))}
          </View>
        </View>
      ))}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background },
  content: { padding: 20, paddingBottom: 36 },
  notice: { color: colors.textMuted, fontSize: 13, marginBottom: 14 },
  errorText: { color: colors.danger, fontSize: 12, marginBottom: 14 },
  row: { marginBottom: 20 },
  gestureLabel: { color: colors.text, fontWeight: '600', marginBottom: 8 },
  actionWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  actionChip: { paddingHorizontal: 12, paddingVertical: 8, borderRadius: 14, backgroundColor: colors.surface },
  actionChipActive: { backgroundColor: colors.accent },
  actionChipDisabled: { opacity: 0.5 },
  actionChipText: { color: colors.textMuted, fontSize: 13 },
  actionChipTextActive: { color: colors.onAccent },
});
