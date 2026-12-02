import React, { useMemo } from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { DeviceConnectionState, TransportStatus } from '../types/connection';
import { ThemeColors, useAppTheme } from '../theme/ThemeProvider';

export function describeConnectionState(state: DeviceConnectionState): string {
  switch (state.status) {
    case 'saved':
      return 'Saved (not connected)';
    case 'disconnected':
      return state.reason ? `Disconnected (${state.reason})` : 'Disconnected';
    case 'connecting':
      return `Connecting (${state.transport.toUpperCase()})…`;
    case 'authenticating':
      return `Authenticating (${state.transport.toUpperCase()})…`;
    case 'online':
      return `Online (${state.activeTransport === 'hybrid' ? 'BLE + LAN' : state.activeTransport.toUpperCase()})`;
    case 'reconnecting':
      return `Reconnecting (attempt ${state.attempt})…`;
    case 'offline':
      return state.reason ? `Offline — ${state.reason}` : 'Offline';
    case 'error':
      return `Error: ${state.message}`;
  }
}

export function ConnectionStatus({
  connection,
  bleState,
  lanState,
}: {
  connection: DeviceConnectionState;
  bleState: TransportStatus;
  lanState: TransportStatus;
}) {
  const { colors } = useAppTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const isOnline = connection.status === 'online';
  return (
    <View style={styles.wrap}>
      <View style={styles.row}>
        <View style={[styles.dot, isOnline ? styles.dotOnline : styles.dotOffline]} />
        <Text style={styles.mainText}>{describeConnectionState(connection)}</Text>
      </View>
      <View style={styles.badges}>
        <TransportBadge label="BLE" status={bleState} colors={colors} styles={styles} />
        <TransportBadge label="LAN" status={lanState} colors={colors} styles={styles} />
      </View>
    </View>
  );
}

function TransportBadge({
  label, status, colors, styles,
}: {
  label: string;
  status: TransportStatus;
  colors: ThemeColors;
  styles: ReturnType<typeof createStyles>;
}) {
  const connected = status === 'connected';
  return (
    <View style={[styles.badge, connected && styles.badgeConnected]}>
      <Text style={[styles.badgeText, connected && styles.badgeTextConnected]}>
        {label}: {status}
      </Text>
    </View>
  );
}

function createStyles(colors: ThemeColors) {
return StyleSheet.create({
  wrap: { gap: 6 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  dot: { width: 9, height: 9, borderRadius: 5 },
  dotOnline: { backgroundColor: colors.ok },
  dotOffline: { backgroundColor: colors.textMuted },
  mainText: { color: colors.text, fontSize: 13, fontWeight: '600' },
  badges: { flexDirection: 'row', gap: 8 },
  badge: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 10,
    backgroundColor: colors.background,
  },
  badgeConnected: { backgroundColor: colors.okFill },
  badgeText: { color: colors.textMuted, fontSize: 12 },
  badgeTextConnected: { color: colors.ok },
});
}
