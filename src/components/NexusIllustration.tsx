import React, { useMemo } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { ThemeColors, useAppTheme } from '../theme/ThemeProvider';

export function NexusIllustration({
  model,
  compact = false,
}: {
  model?: string | null;
  compact?: boolean;
}) {
  const { colors } = useAppTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const audioModel = model?.toLowerCase().includes('audio') ?? false;
  const miniModel = model?.toLowerCase().includes('mini') ?? false;

  return (
    <View style={[styles.wrap, compact && styles.compact]}>
      <View style={[styles.device, audioModel && styles.audioDevice, miniModel && styles.miniDevice]}>
        {audioModel ? (
          <View style={styles.speakerGrille}>
            {Array.from({ length: 5 }, (_, index) => (
              <View key={index} style={styles.grilleLine} />
            ))}
          </View>
        ) : (
          <>
            <View style={styles.eyeRow}>
              <View style={styles.eye} />
              <View style={styles.eye} />
            </View>
            <View style={styles.smile} />
          </>
        )}
        <View style={styles.deviceLight} />
      </View>
      {!audioModel ? (
        <View style={styles.base}>
          <View style={styles.baseLine} />
        </View>
      ) : null}
      <Text style={styles.caption}>{audioModel ? 'NEXUS AUDIO' : 'NEXUS'}</Text>
    </View>
  );
}

function createStyles(colors: ThemeColors) {
return StyleSheet.create({
  wrap: { height: 190, alignItems: 'center', justifyContent: 'center', gap: 12 },
  compact: { height: 60, width: 66, transform: [{ scale: 0.68 }] },
  device: {
    width: 126,
    height: 96,
    borderRadius: 28,
    borderWidth: 2,
    borderColor: colors.surfaceBorder,
    backgroundColor: colors.elevated,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
    shadowColor: colors.accent,
    shadowOpacity: 0.12,
    shadowRadius: 18,
  },
  audioDevice: { width: 110, height: 110, borderRadius: 34 },
  miniDevice: { width: 108, height: 84, borderRadius: 24 },
  eyeRow: { flexDirection: 'row', gap: 28 },
  eye: { width: 10, height: 15, borderRadius: 8, backgroundColor: colors.accent },
  smile: { width: 28, height: 11, borderBottomWidth: 2, borderColor: colors.textMuted, borderRadius: 20 },
  deviceLight: { position: 'absolute', bottom: 11, width: 5, height: 5, borderRadius: 4, backgroundColor: colors.ok },
  base: { width: 146, height: 13, borderRadius: 8, borderWidth: 1, borderColor: colors.surfaceBorder, backgroundColor: colors.surface },
  baseLine: { alignSelf: 'center', marginTop: 4, width: 44, height: 2, borderRadius: 1, backgroundColor: colors.divider },
  speakerGrille: { flexDirection: 'row', gap: 8, height: 42, alignItems: 'center' },
  grilleLine: { width: 3, height: 34, borderRadius: 3, backgroundColor: colors.divider },
  caption: { color: colors.textMuted, fontSize: 10, letterSpacing: 1.4, textTransform: 'uppercase' },
});
}
