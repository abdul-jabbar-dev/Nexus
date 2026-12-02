import React from 'react';
import { View, Text, StyleSheet, Pressable } from 'react-native';
import { colors } from '../theme/colors';

export default function OnboardingScreen({ onDone }: { onDone: () => void }) {
  return (
    <View style={styles.container}>
      <Text style={styles.title}>Meet NEXUS</Text>
      <Text style={styles.body}>
        Your companion robot connects over Bluetooth first for discovery and pairing, then
        optionally joins your Wi-Fi for richer LAN features.
      </Text>
      <Pressable style={styles.primaryButton} onPress={onDone}>
        <Text style={styles.primaryButtonText}>Continue</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, padding: 24, justifyContent: 'center', backgroundColor: colors.background },
  title: { fontSize: 24, fontWeight: '700', color: colors.text, marginBottom: 12 },
  body: { fontSize: 15, color: colors.textMuted, marginBottom: 24 },
  primaryButton: { backgroundColor: colors.accent, borderRadius: 16, paddingVertical: 14, alignItems: 'center' },
  primaryButtonText: { color: colors.onAccent, fontSize: 16, fontWeight: '600' },
});
