import React, { useMemo } from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { ChannelDiscoveryStatus, DiscoverySnapshot } from '../connectivity/DiscoveryManager';
import { ThemeColors, useAppTheme } from '../theme/ThemeProvider';

export function DiscoveryStatus({ snapshot }: { snapshot: DiscoverySnapshot }) {
  const { colors } = useAppTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  return (
    <View style={styles.card}>
      <Text style={styles.heading}>Discovery Status</Text>
      <ChannelRow label="Bluetooth (BLE)" status={snapshot.bleStatus} message={snapshot.bleMessage} colors={colors} styles={styles} />
      <ChannelRow label="Wi-Fi / LAN (mDNS)" status={snapshot.lanStatus} message={snapshot.lanMessage} colors={colors} styles={styles} />
    </View>
  );
}

function ChannelRow({
  label,
  status,
  message,
  colors,
  styles,
}: {
  label: string;
  status: ChannelDiscoveryStatus;
  message: string | null;
  colors: ThemeColors;
  styles: ReturnType<typeof createStyles>;
}) {
  return (
    <View style={styles.row}>
      <View style={styles.rowHeader}>
        <Text style={styles.label}>{label}</Text>
        <Text style={[styles.status, statusColor(status, colors)]}>{status.toUpperCase()}</Text>
      </View>
      {message ? <Text style={styles.message}>{message}</Text> : null}
    </View>
  );
}

function statusColor(status: ChannelDiscoveryStatus, colors: ThemeColors) {
  switch (status) {
    case 'scanning':
      return { color: colors.accent };
    case 'completed':
      return { color: colors.ok };
    case 'blocked':
      return { color: colors.warn };
    case 'permission_denied':
    case 'error':
      return { color: colors.danger };
    default:
      return { color: colors.textMuted };
  }
}

function createStyles(colors: ThemeColors) {
return StyleSheet.create({
  card: {
    backgroundColor: colors.surface,
    borderRadius: 16,
    padding: 14,
    gap: 10,
    borderWidth: 1,
    borderColor: colors.surfaceBorder,
  },
  heading: { color: colors.text, fontSize: 14, fontWeight: '700' },
  row: { gap: 4 },
  rowHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  label: { color: colors.text, fontSize: 13, fontWeight: '600' },
  status: { fontSize: 11, fontWeight: '700' },
  message: { color: colors.textMuted, fontSize: 12 },
});
}
