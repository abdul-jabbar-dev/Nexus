import React from 'react';
import { View, Text, StyleSheet, Pressable } from 'react-native';
import { SavedDeviceRecord } from '../types/device';
import { DeviceConnectionSnapshot } from '../types/connection';
import { ConnectionStatus } from './ConnectionStatus';
import { colors } from '../theme/colors';

export function DeviceCard({
  device,
  snapshot,
  selected,
  onSelect,
  onOpenDashboard,
}: {
  device: SavedDeviceRecord;
  snapshot?: DeviceConnectionSnapshot;
  selected: boolean;
  onSelect: () => void;
  onOpenDashboard: () => void;
}) {
  const conn = snapshot?.connection ?? { status: 'saved' as const };
  const bleState = snapshot?.bleState ?? 'disconnected';
  const lanState = snapshot?.lanState ?? 'disconnected';
  const lastConnText = device.lastConnectedAt
    ? new Date(device.lastConnectedAt).toLocaleString()
    : 'Never';

  return (
    <Pressable
      onPress={onSelect}
      style={[styles.card, selected && styles.cardSelected]}
    >
      <View style={styles.header}>
        <View style={styles.titleWrap}>
          <Text style={styles.name}>{device.displayName}</Text>
          {selected && (
            <View style={styles.activePill}>
              <Text style={styles.activePillText}>Active</Text>
            </View>
          )}
        </View>
        <Pressable onPress={onOpenDashboard} style={styles.detailsBtn}>
          <Text style={styles.detailsBtnText}>Dashboard</Text>
        </Pressable>
      </View>

      <View style={styles.meta}>
        <Text style={styles.metaText}>ID: {device.deviceId}</Text>
        <Text style={styles.metaText}>Model: {device.model ?? 'Unavailable'}</Text>
        <Text style={styles.metaText}>Firmware: {device.firmwareVersion ?? 'Unavailable'}</Text>
        <Text style={styles.metaText}>Last connected: {lastConnText}</Text>
      </View>

      <ConnectionStatus connection={conn} bleState={bleState} lanState={lanState} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: colors.surface,
    borderRadius: 18,
    padding: 16,
    borderWidth: 1,
    borderColor: colors.divider,
    gap: 10,
  },
  cardSelected: {
    borderColor: colors.accent,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  titleWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flex: 1,
  },
  name: { color: colors.text, fontSize: 17, fontWeight: '700' },
  activePill: {
    backgroundColor: colors.accent,
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 8,
  },
  activePillText: { color: colors.onAccent, fontSize: 11, fontWeight: '700' },
  detailsBtn: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 10,
    backgroundColor: colors.background,
  },
  detailsBtnText: { color: colors.accent, fontSize: 12, fontWeight: '600' },
  meta: { gap: 2 },
  metaText: { color: colors.textMuted, fontSize: 12 },
});
