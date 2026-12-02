import React, { useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useDeviceStore, ExpressionName } from '../data/DeviceRepository';
import { NexusIllustration } from '../components/NexusIllustration';
import { ThemeColors, useAppTheme } from '../theme/ThemeProvider';
import { FacePreset } from '../types/configuration';

const EXPRESSIONS: ExpressionName[] = [
  'happy', 'calm', 'playful', 'sleepy', 'surprised', 'sad', 'angry', 'thinking', 'love',
];
const PRESETS: Array<{ id: FacePreset; label: string }> = [
  { id: 'NORMAL', label: 'Normal' },
  { id: 'CAT', label: 'Cat' },
  { id: 'TIGER', label: 'Tiger' },
  { id: 'PANDA', label: 'Panda' },
  { id: 'TIME', label: 'Time Only' },
];
const PERSONALITIES = ['CALM', 'HAPPY', 'PLAYFUL', 'SLEEPY'];

export default function PetScreen() {
  const { colors } = useAppTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const selectedDeviceId = useDeviceStore((state) => state.selectedDeviceId);
  const activeDevice = useDeviceStore((state) =>
    selectedDeviceId ? state.devices[selectedDeviceId] ?? null : null,
  );
  const pendingCommand = useDeviceStore((state) => state.pendingCommand);
  const lastError = useDeviceStore((state) => state.lastError);
  const setExpression = useDeviceStore((state) => state.setExpression);
  const setFacePreset = useDeviceStore((state) => state.setFacePreset);
  const setPersonality = useDeviceStore((state) => state.setPersonality);
  const sendInstantMessage = useDeviceStore((state) => state.sendInstantMessage);
  const clearError = useDeviceStore((state) => state.clearError);
  const [message, setMessage] = useState('');
  const expression = activeDevice?.cachedConfig.expression;
  const canControl =
    !!activeDevice &&
    (activeDevice.capabilities.oled !== false ||
      (activeDevice.features ?? []).includes('expressions'));

  function run(action: () => Promise<void>) {
    clearError();
    void action().catch(() => undefined);
  }

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
      <Text style={styles.title}>Expressions</Text>
      <Text style={styles.subtitle}>
        {activeDevice ? activeDevice.displayName : 'Connect a NEXUS device to continue'}
      </Text>

      <View style={styles.heroCard}>
        <NexusIllustration model={activeDevice?.model} />
        <Text style={styles.liveLabel}>LIVE EXPRESSION</Text>
        <Text style={styles.liveValue}>{expression ?? 'Not synced'}</Text>
      </View>

      {!canControl ? (
        <Text style={styles.notice}>Expression controls are unavailable on this device.</Text>
      ) : (
        <>
          <View style={styles.card}>
            <Text style={styles.sectionTitle}>Choose Expression</Text>
            <View style={styles.grid}>
              {EXPRESSIONS.map((item) => (
                <Pressable
                  key={item}
                  disabled={pendingCommand}
                  onPress={() => run(() => setExpression(item))}
                  style={[styles.chip, expression === item && styles.chipActive]}
                >
                  <Text style={[styles.chipText, expression === item && styles.activeText]}>{item}</Text>
                </Pressable>
              ))}
            </View>
          </View>

          {activeDevice?.capabilities.oled !== false ? (
            <View style={styles.card}>
              <Text style={styles.sectionTitle}>Face Preset</Text>
              <View style={styles.grid}>
                {PRESETS.map((preset) => (
                  <Pressable
                    key={preset.id}
                    disabled={pendingCommand}
                    onPress={() => run(() => setFacePreset(preset.id))}
                    style={[
                      styles.chip,
                      activeDevice.cachedConfig.facePreset === preset.id && styles.chipActive,
                    ]}
                  >
                    <Text style={[styles.chipText, activeDevice.cachedConfig.facePreset === preset.id && styles.activeText]}>
                      {preset.label}
                    </Text>
                  </Pressable>
                ))}
              </View>
            </View>
          ) : null}

          <View style={styles.card}>
            <Text style={styles.sectionTitle}>Personality / Mood</Text>
            <View style={styles.pillRow}>
              {PERSONALITIES.map((personality) => (
                <Pressable
                  key={personality}
                  disabled={pendingCommand}
                  onPress={() => run(() => setPersonality(personality))}
                  style={[
                    styles.chip,
                    activeDevice?.cachedConfig.personalityId === personality && styles.chipActive,
                  ]}
                >
                  <Text style={styles.chipText}>{personality.toLowerCase()}</Text>
                </Pressable>
              ))}
            </View>
          </View>

          {activeDevice?.capabilities.oled === true ? (
            <View style={styles.card}>
              <Text style={styles.sectionTitle}>Instant OLED Message</Text>
              <TextInput
                value={message}
                onChangeText={setMessage}
                maxLength={64}
                placeholder="Write a short message"
                placeholderTextColor={colors.textMuted}
                style={styles.input}
              />
              <Pressable
                disabled={pendingCommand || !message.trim()}
                onPress={() =>
                  run(() => sendInstantMessage(message).then(() => setMessage('')))
                }
                style={[styles.button, (pendingCommand || !message.trim()) && styles.disabled]}
              >
                <Text style={styles.buttonText}>{pendingCommand ? 'Sending…' : 'Send to NEXUS'}</Text>
              </Pressable>
            </View>
          ) : null}
        </>
      )}
      {lastError ? <Text style={styles.error}>{lastError}</Text> : null}
    </ScrollView>
  );
}

function createStyles(colors: ThemeColors) {
return StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  content: { padding: 20, gap: 14, paddingBottom: 36 },
  title: { color: colors.text, fontSize: 26, fontWeight: '600' },
  subtitle: { color: colors.textMuted, fontSize: 13, marginTop: -8 },
  heroCard: { backgroundColor: colors.surface, borderRadius: 16, borderColor: colors.surfaceBorder, borderWidth: 1, padding: 14, alignItems: 'center' },
  liveLabel: { color: colors.textMuted, letterSpacing: 1.5, fontSize: 10 },
  liveValue: { color: colors.accent, fontSize: 18, fontWeight: '600', textTransform: 'capitalize', marginTop: 4 },
  card: { backgroundColor: colors.surface, borderRadius: 16, borderColor: colors.surfaceBorder, borderWidth: 1, padding: 16, gap: 13 },
  sectionTitle: { color: colors.text, fontSize: 15, fontWeight: '600' },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  pillRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { backgroundColor: colors.elevated, borderColor: colors.surfaceBorder, borderWidth: 1, paddingHorizontal: 13, paddingVertical: 10, borderRadius: 12 },
  chipActive: { backgroundColor: colors.accentFill, borderColor: colors.accent },
  chipText: { color: colors.textMuted, fontSize: 12, fontWeight: '600', textTransform: 'capitalize' },
  activeText: { color: colors.accent },
  input: { color: colors.text, backgroundColor: colors.elevated, borderRadius: 12, padding: 13, fontSize: 13 },
  button: { backgroundColor: colors.accentFill, borderRadius: 12, borderWidth: 1, borderColor: colors.accent, alignItems: 'center', paddingVertical: 13 },
  buttonText: { color: colors.accent, fontWeight: '700' },
  disabled: { opacity: 0.45 },
  notice: { color: colors.textMuted, padding: 14, backgroundColor: colors.surface, borderRadius: 12 },
  error: { color: colors.danger, fontSize: 12 },
});
}
