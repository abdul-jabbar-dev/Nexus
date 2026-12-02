import React, { useMemo } from 'react';
import { View, Text, StyleSheet, Pressable } from 'react-native';
import { SavedDeviceRecord } from '../types/device';
import { DeviceConnectionSnapshot } from '../types/connection';
import { NexusIllustration } from './NexusIllustration';
import { ThemeColors, useAppTheme } from '../theme/ThemeProvider';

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
  const { colors } = useAppTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const bleOnline = snapshot?.bleState === 'connected';
  const lanOnline = snapshot?.lanState === 'connected';
  const activeTransports = [bleOnline ? 'BLE' : null, lanOnline ? 'LAN' : null]
    .filter(Boolean)
    .join(' + ');
  const transportLabel = activeTransports || 'Saved · Offline';
  const lastConnected = device.lastConnectedAt
    ? new Date(device.lastConnectedAt).toLocaleDateString()
    : 'Never connected';

  return (
    <View style={[styles.card, selected && styles.cardSelected]}>
      <Pressable onPress={onSelect} style={styles.mainRow}>
        <NexusIllustration model={device.model} compact />
        <View style={styles.info}>
          <View style={styles.sourcePill}>
            <View style={[styles.statusDot, (bleOnline || lanOnline) && styles.statusOnline]} />
            <Text style={styles.sourceText}>{transportLabel}</Text>
          </View>
          <Text style={styles.name} numberOfLines={1}>{device.displayName}</Text>
          <Text style={styles.metaText} numberOfLines={1}>{device.deviceId}</Text>
          <View style={styles.badgeRow}>
            <Text style={styles.modelBadge}>{device.model ?? 'Model unavailable'}</Text>
            {selected ? <Text style={styles.activeBadge}>ACTIVE</Text> : null}
          </View>
        </View>
        <Pressable
          onPress={onOpenDashboard}
          style={styles.detailsButton}
          accessibilityLabel={`Device info for ${device.displayName}`}
          hitSlop={8}
        >
          <Text style={styles.detailsIcon}>ⓘ</Text>
        </Pressable>
      </Pressable>
      <View style={styles.footer}>
        <Text style={styles.footerText}>
          {snapshot?.bleRssi != null
            ? `BLE ${snapshot.bleRssi} dBm`
            : device.cachedConfig.wifiConnected === false
              ? 'Wi-Fi disconnected'
              : device.cachedConfig.ipAddress ?? device.lanMetadata?.ip
                ? `IP ${device.cachedConfig.ipAddress ?? device.lanMetadata?.ip}`
                : 'Signal unavailable'}
        </Text>
        <Text style={styles.footerText}>
          {device.cachedConfig.wifiConnected === false
            ? 'Wi-Fi disconnected'
            : device.cachedConfig.wifiSsid
            ? `Wi-Fi · ${device.cachedConfig.wifiSsid}`
            : `Last connected · ${lastConnected}`}
        </Text>
      </View>
    </View>
  );
}

function createStyles(colors: ThemeColors) {
return StyleSheet.create({
  card: {
    backgroundColor: colors.surface,
    borderRadius: 16,
    padding: 12,
    borderWidth: 1,
    borderColor: colors.surfaceBorder,
    gap: 8,
  },
  cardSelected: { borderColor: colors.accent },
  mainRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  info: { flex: 1, gap: 4 },
  sourcePill: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: colors.accentFill,
    borderRadius: 10,
    paddingVertical: 4,
    paddingHorizontal: 7,
  },
  statusDot: { width: 5, height: 5, borderRadius: 3, backgroundColor: colors.textMuted },
  statusOnline: { backgroundColor: colors.ok },
  sourceText: { color: colors.accent, fontSize: 9, fontWeight: '600' },
  name: { color: colors.text, fontSize: 14, fontWeight: '600' },
  metaText: { color: colors.textMuted, fontSize: 10 },
  badgeRow: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  modelBadge: { color: colors.accent, fontSize: 9, fontWeight: '700' },
  activeBadge: { color: colors.ok, fontSize: 8, fontWeight: '700' },
  detailsButton: {
    width: 36,
    height: 36,
    borderRadius: 19,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.elevated,
  },
  detailsIcon: { color: colors.accent, fontSize: 19 },
  footer: { borderTopWidth: 1, borderTopColor: colors.divider, paddingTop: 7, flexDirection: 'row', justifyContent: 'space-between', gap: 8 },
  footerText: { color: colors.textMuted, fontSize: 9 },
});
}
