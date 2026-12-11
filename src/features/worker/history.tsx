import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { formatActionLabel } from './engine';
import { openWorkerScreen, useWorker } from './session';
import type { WorkLog } from './types';
import { type } from './typography';
import { Chip, color, Copy, Empty, MenuRow, Page, Surface, TextLine } from './ui';

type PeriodFilter = 'today' | 'week' | 'all';

export function HistoryTabScreen() {
  const { state, driver, center } = useWorker();
  const [period, setPeriod] = useState<PeriodFilter>('today');

  const filteredLogs = useMemo(() => {
    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);
    const weekAgo = startOfToday.getTime() - 6 * 86_400_000;

    return state.logs.filter((log) => {
      if (driver && log.driverId !== driver.id) return false;
      if (period === 'today') return log.timestamp >= startOfToday.getTime();
      if (period === 'week') return log.timestamp >= weekAgo;
      return true;
    });
  }, [driver, period, state.logs]);

  const stats = useMemo(() => {
    const ok = filteredLogs.filter((l) => l.status === 'success');
    return {
      total: ok.length,
      normalPickup: ok.filter((l) => l.action === 'normal_pickup' || l.action === 'center_load_normal').length,
      normalDeploy: ok.filter((l) => l.action === 'normal_deploy').length,
      faultPickup: ok.filter((l) => l.action === 'fault_pickup').length,
      centerReturn: ok.filter((l) => l.action === 'center_unload_fault' || l.action === 'center_unload_normal').length,
    };
  }, [filteredLogs]);

  const visitedSummary = useMemo(() => {
    const map = new Map<string, { name: string; count: number; lastAt: number; actions: Set<string> }>();
    for (const log of filteredLogs) {
      const existing = map.get(log.locationId);
      if (existing) {
        existing.count += 1;
        existing.lastAt = Math.max(existing.lastAt, log.timestamp);
        existing.actions.add(formatActionLabel(log.action));
      } else {
        map.set(log.locationId, {
          name: log.locationName,
          count: 1,
          lastAt: log.timestamp,
          actions: new Set([formatActionLabel(log.action)]),
        });
      }
    }
    return Array.from(map.entries()).map(([id, value]) => ({ id, ...value }));
  }, [filteredLogs]);

  const formatTime = (log: WorkLog) =>
    new Date(log.timestamp).toLocaleString('ko-KR', {
      month: 'numeric',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });

  return (
    <Page
      title="업무 이력"
      subtitle={`${center.name} · 기간별 실적과 방문 대여소별 QR 처리 기록`}
      tab>
      {/* Period Segment Filter (matching mobile-app rental.tsx segment) */}
      <View style={styles.segment}>
        {(
          [
            { key: 'today', label: '오늘' },
            { key: 'week', label: '최근 7일' },
            { key: 'all', label: '전체' },
          ] as const
        ).map((tab) => {
          const active = period === tab.key;
          return (
            <Pressable
              key={tab.key}
              accessibilityRole="button"
              accessibilityState={{ selected: active }}
              onPress={() => setPeriod(tab.key)}
              style={[styles.segmentItem, active && styles.segmentActive]}>
              <Copy style={[styles.segmentText, active && styles.segmentTextActive]}>{tab.label}</Copy>
            </Pressable>
          );
        })}
      </View>

      {/* Period Performance Summary */}
      <Surface>
        <View style={styles.rowBetween}>
          <TextLine kind="heading">기간별 실적</TextLine>
          <Chip tone="green">총 {stats.total}건 처리</Chip>
        </View>
        <View style={styles.statRow}>
          <View style={styles.statCell}>
            <Copy style={styles.statLabel}>정상 회수</Copy>
            <Copy style={styles.statValue}>{stats.normalPickup}대</Copy>
          </View>
          <View style={styles.statCell}>
            <Copy style={styles.statLabel}>정상 배치</Copy>
            <Copy style={styles.statValue}>{stats.normalDeploy}대</Copy>
          </View>
          <View style={styles.statCell}>
            <Copy style={styles.statLabel}>고장 회수</Copy>
            <Copy style={[styles.statValue, stats.faultPickup > 0 && { color: color.danger }]}>
              {stats.faultPickup}대
            </Copy>
          </View>
          <View style={styles.statCell}>
            <Copy style={styles.statLabel}>센터 반납</Copy>
            <Copy style={styles.statValue}>{stats.centerReturn}대</Copy>
          </View>
        </View>
      </Surface>

      {/* Visited Locations */}
      <View style={styles.sectionHeader}>
        <TextLine kind="heading">방문 대여소 · 센터</TextLine>
        <Copy style={styles.sectionMeta}>{visitedSummary.length}곳</Copy>
      </View>

      {visitedSummary.length ? (
        <View style={styles.visitedList}>
          {visitedSummary.map((item) => (
            <Surface key={item.id} style={styles.visitedCard}>
              <View style={styles.rowBetween}>
                <Copy style={styles.visitedName}>{item.name}</Copy>
                <Chip tone="plain">{item.count}대</Chip>
              </View>
              <Copy style={styles.visitedMeta}>{Array.from(item.actions).join(' · ')}</Copy>
            </Surface>
          ))}
        </View>
      ) : (
        <Empty title="방문 기록이 없어요" description="QR 작업을 완료하면 방문 대여소와 실적이 자동으로 집계됩니다." />
      )}

      {/* Detailed Work Logs */}
      <View style={styles.sectionHeader}>
        <TextLine kind="heading">상세 QR 작업 기록</TextLine>
        <Copy style={styles.sectionMeta}>{filteredLogs.length}건</Copy>
      </View>

      {filteredLogs.length ? (
        <View>
          {filteredLogs.map((log) => (
            <MenuRow
              key={log.id}
              variant="list"
              title={`${log.locationName} · ${formatActionLabel(log.action)}`}
              detail={`${log.bikeId} · ${formatTime(log)}`}
              value={log.status === 'success' ? '완료' : '확인'}
              icon={log.locationType === 'center' ? 'pin' : 'bike'}
              onPress={() => openWorkerScreen('log', { id: log.id })}
            />
          ))}
        </View>
      ) : (
        <Empty title="상세 기록이 없어요" description="선택한 기간에 완료된 QR 작업 이력이 없습니다." />
      )}
    </Page>
  );
}

const styles = StyleSheet.create({
  segment: { flexDirection: 'row', gap: 8 },
  segmentItem: {
    flex: 1,
    minHeight: 44,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: color.line,
    backgroundColor: color.white,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 10,
  },
  segmentActive: { backgroundColor: color.soft, borderColor: color.accent },
  segmentText: { ...type.label, color: color.muted },
  segmentTextActive: { color: color.accent },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  statRow: { flexDirection: 'row', gap: 8 },
  statCell: {
    flex: 1,
    backgroundColor: color.bg,
    borderRadius: 12,
    paddingVertical: 10,
    paddingHorizontal: 6,
    alignItems: 'center',
    gap: 2,
  },
  statLabel: { ...type.caption, fontSize: 11, color: color.muted, textAlign: 'center' },
  statValue: { ...type.action, color: color.ink, fontVariant: ['tabular-nums'] },
  sectionHeader: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', marginTop: 4 },
  sectionMeta: { ...type.caption, color: color.muted },
  visitedList: { gap: 8 },
  visitedCard: { paddingVertical: 12, gap: 4 },
  visitedName: { ...type.action, color: color.ink },
  visitedMeta: { ...type.caption, color: color.muted },
});
