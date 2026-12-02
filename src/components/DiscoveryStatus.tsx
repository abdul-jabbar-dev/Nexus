import React from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { ChannelDiscoveryStatus, DiscoverySnapshot } from '../connectivity/DiscoveryManager';
import { colors } from '../theme/colors';

export function DiscoveryStatus({ snapshot }: { snapshot: DiscoverySnapshot }) {
  return (
    <View style={styles.card}>
      <Text style={styles.heading}>Discovery Status</Text>
      <ChannelRow label="Bluetooth (BLE)" status={snapshot.bleStatus} message={snapshot.bleMessage} />
      <ChannelRow label="Wi-Fi / LAN (mDNS)" status={snapshot.lanStatus} message={snapshot.lanMessage} />
    </View>
  );
}

function ChannelRow({
  label,
  status,
  message,
}: {
  label: string;
  status: ChannelDiscoveryStatus;
  message: string | null;
}) {
  return (
    <View style={styles.row}>
      <View style={styles.rowHeader}>
        <Text style={styles.label}>{label}</Text>
        <Text style={[styles.status, statusColor(status)]}>{status.toUpperCase()}</Text>
      </View>
      {message ? <Text style={styles.message}>{message}</Text> : null}
    </View>
  );
}

function statusColor(status: ChannelDiscoveryStatus) {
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

const styles = StyleSheet.create({
  card: {
    backgroundColor: colors.surface,
    borderRadius: 16,
    padding: 14,
    gap: 10,
    borderWidth: 1,
    borderColor: colors.divider,
  },
  heading: { color: colors.text, fontSize: 14, fontWeight: '700' },
  row: { gap: 4 },
  rowHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  label: { color: colors.text, fontSize: 13, fontWeight: '600' },
  status: { fontSize: 11, fontWeight: '700' },
  message: { color: colors.textMuted, fontSize: 12 },
});
