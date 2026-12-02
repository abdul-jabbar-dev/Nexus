import React from 'react';
import { View, Text, StyleSheet, Pressable } from 'react-native';
import { colors } from '../theme/colors';

export function EmptyDevicesState({ onConnectPress }: { onConnectPress: () => void }) {
  return (
    <View style={styles.card}>
      <Text style={styles.title}>No NEXUS Companion Paired</Text>
      <Text style={styles.body}>
        Connect your ESP32-WROOM-DA NEXUS device over Bluetooth or local Wi-Fi to view live
        status, expressions, and device settings.
      </Text>
      <Pressable style={styles.button} onPress={onConnectPress}>
        <Text style={styles.buttonText}>Connect Companion</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: colors.surface,
    borderRadius: 20,
    padding: 24,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: colors.surfaceBorder,
    gap: 12,
  },
  title: { color: colors.text, fontSize: 18, fontWeight: '700', textAlign: 'center' },
  body: { color: colors.textMuted, fontSize: 14, textAlign: 'center', lineHeight: 20 },
  button: {
    marginTop: 8,
    backgroundColor: colors.accent,
    paddingHorizontal: 24,
    paddingVertical: 14,
    borderRadius: 16,
  },
  buttonText: { color: colors.onAccent, fontSize: 15, fontWeight: '700' },
});
