import React from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { ExpressionName } from '../data/DeviceRepository';
import { colors } from '../theme/colors';

/**
 * Placeholder face: emoji-per-expression. Swap for an animated SVG/Lottie
 * component in Phase 2 design-system work — kept intentionally simple so
 * this scaffold has zero extra native/animation dependencies to configure
 * before it even runs once.
 */
const EMOJI: Record<ExpressionName, string> = {
  happy: '😊',
  calm: '😌',
  playful: '😜',
  sleepy: '😴',
  surprised: '😮',
  sad: '😢',
  angry: '😠',
  thinking: '🤔',
  love: '🥰',
};

export function PetFace({ expression, size = 160 }: { expression: ExpressionName; size?: number }) {
  return (
    <View style={[styles.circle, { width: size, height: size, borderRadius: size / 2 }]}>
      <Text style={{ fontSize: size * 0.5 }}>{EMOJI[expression]}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  circle: {
    backgroundColor: colors.accent + '22',
    alignItems: 'center',
    justifyContent: 'center',
  },
});
