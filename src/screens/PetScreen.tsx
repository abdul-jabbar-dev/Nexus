import React from 'react';
import { View, Text, StyleSheet, Pressable, ScrollView } from 'react-native';
import { useDeviceStore, ExpressionName } from '../data/DeviceRepository';
import { PetFace } from '../components/PetFace';
import { colors } from '../theme/colors';

const EXPRESSIONS: ExpressionName[] = [
  'happy',
  'sad',
  'sleepy',
  'surprised',
  'love',
  'angry',
  'playful',
];

export default function PetScreen() {
  const {
    devices,
    selectedDeviceId,
    pendingCommand,
    lastError,
    setExpression,
  } = useDeviceStore();

  const activeDevice = selectedDeviceId ? devices[selectedDeviceId] : null;
  const expression = activeDevice?.cachedConfig.expression ?? 'sleepy';

  async function handleSelect(name: ExpressionName) {
    try {
      await setExpression(name);
    } catch {
      // Surfaced via lastError
    }
  }

  return (
    <View style={styles.container}>
      <Pressable onPress={() => void handleSelect('happy')} style={styles.faceWrap}>
        <PetFace expression={expression} size={220} />
      </Pressable>
      <Text style={styles.hint}>
        {activeDevice
          ? pendingCommand
            ? 'Sending expression…'
            : `Tap ${activeDevice.displayName}'s face for a reaction`
          : 'Connect a NEXUS companion to control expressions'}
      </Text>

      {lastError ? <Text style={styles.errorText}>{lastError}</Text> : null}

      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.row}>
        {EXPRESSIONS.map((name) => (
          <Pressable
            key={name}
            disabled={!activeDevice || pendingCommand}
            onPress={() => void handleSelect(name)}
            style={[
              styles.chip,
              expression === name && styles.chipActive,
              (!activeDevice || pendingCommand) && styles.chipDisabled,
            ]}
          >
            <Text style={[styles.chipText, expression === name && styles.chipTextActive]}>
              {name}
            </Text>
          </Pressable>
        ))}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, padding: 20, backgroundColor: colors.background, alignItems: 'center' },
  faceWrap: { marginTop: 24, marginBottom: 12 },
  hint: { color: colors.textMuted, marginBottom: 12, textAlign: 'center' },
  errorText: { color: colors.danger, fontSize: 12, marginBottom: 12, textAlign: 'center' },
  row: { gap: 8, paddingHorizontal: 4 },
  chip: {
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 20,
    backgroundColor: colors.surface,
  },
  chipActive: { backgroundColor: colors.accent },
  chipDisabled: { opacity: 0.5 },
  chipText: { color: colors.text, fontWeight: '500' },
  chipTextActive: { color: colors.onAccent },
});
