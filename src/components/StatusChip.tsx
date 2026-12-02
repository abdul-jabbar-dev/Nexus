import React from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { colors } from '../theme/colors';

/** Never relies on color alone — always icon-like dot plus text label. */
export function StatusChip({ label, ok }: { label: string; ok: boolean }) {
  return (
    <View style={styles.chip}>
      <View style={[styles.dot, { backgroundColor: ok ? '#4CAF50' : colors.textMuted }]} />
      <Text style={styles.text}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 12,
    backgroundColor: colors.surface,
  },
  dot: { width: 8, height: 8, borderRadius: 4 },
  text: { color: colors.text, fontSize: 12, fontWeight: '600' },
});
