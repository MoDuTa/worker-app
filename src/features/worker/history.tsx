import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { HISTORY_PAGE_DEFAULT, validateDateRange } from './api';
import { formatActionLabel } from './engine';
import { openWorkerScreen, useWorker } from './session';
import type { WorkLog } from './types';
import { type } from './typography';
import { Button, Chip, color, Copy, Empty, Field, MenuRow, Page, Surface, TextLine } from './ui';

type PeriodFilter = 'today' | 'week' | 'all' | 'custom';

function toDateInput(ts: number) {
  const d = new Date(ts);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function HistoryTabScreen() {
  const { state, driver, center } = useWorker();
  const [period, setPeriod] = useState<PeriodFilter>('today');
  const [startDate, setStartDate] = useState(() => toDateInput(Date.now() - 6 * 86_400_000));
  const [endDate, setEndDate] = useState(() => toDateInput(Date.now()));
  const [visibleCount, setVisibleCount] = useState(HISTORY_PAGE_DEFAULT);

  const customRange = useMemo(
    () => (period === 'custom' ? validateDateRange(startDate, endDate) : null),
    [endDate, period, startDate],
  );

  const inSelectedRange = useMemo(() => {
    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);
    const weekAgo = startOfToday.getTime() - 6 * 86_400_000;

    return (timestamp: number) => {
      if (period === 'today') return timestamp >= startOfToday.getTime();
      if (period === 'week') return timestamp >= weekAgo;
      if (period === 'custom') {
        if (!customRange || !customRange.ok) return false;
        return timestamp >= customRange.startMs && timestamp <= customRange.endMs;
      }
      return true;
    };
  }, [customRange, period]);

  const filteredLogs = useMemo(() => {
    return state.logs.filter((log) => {
      if (driver && log.driverId !== driver.id) return false;
      return inSelectedRange(log.timestamp);
    });
  }, [driver, inSelectedRange, state.logs]);

  const filteredNotFound = useMemo(() => {
    return state.notFoundReports.filter((rep) => {
      if (driver && rep.driverId !== driver.id) return false;
      return inSelectedRange(rep.reportedAt);
    });
  }, [driver, inSelectedRange, state.notFoundReports]);

  const visibleLogs = filteredLogs.slice(0, visibleCount);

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
      subtitle={`${center.name} · 기간별 QR 스캔 및 현장 미발견 보고 기록`}
      tab>
      {/* Period Segment Filter (matching mobile-app rental.tsx segment + F-FOP-06 custom date range) */}
      <View style={styles.segment}>
        {(
          [
            { key: 'today', label: '오늘' },
            { key: 'week', label: '최근 7일' },
            { key: 'all', label: '전체' },
            { key: 'custom', label: '직접 설정' },
          ] as const
        ).map((tab) => {
          const active = period === tab.key;
          return (
            <Pressable
              key={tab.key}
              accessibilityRole="button"
              accessibilityState={{ selected: active }}
              onPress={() => {
                setPeriod(tab.key);
                setVisibleCount(HISTORY_PAGE_DEFAULT);
              }}
              style={[styles.segmentItem, active && styles.segmentActive]}>
              <Copy style={[styles.segmentText, active && styles.segmentTextActive]}>{tab.label}</Copy>
            </Pressable>
          );
        })}
      </View>

      {period === 'custom' ? (
        <Surface>
          <View style={styles.dateRow}>
            <View style={styles.dateField}>
              <Field
                label="시작일"
                placeholder="YYYY-MM-DD"
                value={startDate}
                onChangeText={(v) => {
                  setStartDate(v);
                  setVisibleCount(HISTORY_PAGE_DEFAULT);
                }}
              />
            </View>
            <View style={styles.dateField}>
              <Field
                label="종료일"
                placeholder="YYYY-MM-DD"
                value={endDate}
                onChangeText={(v) => {
                  setEndDate(v);
                  setVisibleCount(HISTORY_PAGE_DEFAULT);
                }}
              />
            </View>
          </View>
          {customRange && !customRange.ok ? (
            <TextLine kind="danger">{customRange.error}</TextLine>
          ) : null}
        </Surface>
      ) : null}

      {/* Not Found Reports (F-FOP-08 A1) */}
      {filteredNotFound.length > 0 ? (
        <>
          <View style={styles.sectionHeader}>
            <TextLine kind="heading">현장 미발견 보고</TextLine>
            <Copy style={styles.sectionMeta}>{filteredNotFound.length}건</Copy>
          </View>
          <View style={styles.visitedList}>
            {filteredNotFound.map((rep) => (
              <Surface key={rep.id} style={styles.visitedCard}>
                <View style={styles.rowBetween}>
                  <Copy style={styles.visitedName}>
                    {rep.stationName} · {rep.bikeId}
                  </Copy>
                  <Chip
                    tone={
                      rep.status === 'long_term_unrecovered'
                        ? 'green'
                        : rep.status === 'processing'
                          ? 'amber'
                          : 'red'
                    }>
                    {rep.status === 'long_term_unrecovered'
                      ? '장기 미회수 반영 완료'
                      : rep.status === 'processing'
                        ? '반영 처리 중'
                        : '반영 실패'}
                  </Chip>
                </View>
                <Copy style={styles.visitedMeta}>{rep.memo}</Copy>
                <Copy style={styles.visitedMeta}>
                  {new Date(rep.reportedAt).toLocaleString('ko-KR', {
                    month: 'numeric',
                    day: 'numeric',
                    hour: '2-digit',
                    minute: '2-digit',
                  })}
                </Copy>
              </Surface>
            ))}
          </View>
        </>
      ) : null}

      {/* Detailed Work Logs */}
      <View style={styles.sectionHeader}>
        <TextLine kind="heading">상세 QR 작업 기록</TextLine>
        <Copy style={styles.sectionMeta}>{filteredLogs.length}건</Copy>
      </View>

      {visibleLogs.length ? (
        <View style={styles.logListWrap}>
          {visibleLogs.map((log) => (
            <MenuRow
              key={log.id}
              variant="list"
              title={`${log.locationName} · ${formatActionLabel(log.action)}`}
              detail={`${log.bikeId} · ${formatTime(log)}`}
              value={log.status === 'confirmed' ? '확정' : log.status === 'processing' ? '처리 중' : '실패'}
              icon={log.locationType === 'center' ? 'pin' : 'bike'}
              onPress={() => openWorkerScreen('log', { id: log.id })}
            />
          ))}
          {filteredLogs.length > visibleLogs.length ? (
            <Button
              title={`더 보기 (${filteredLogs.length - visibleLogs.length}건 남음)`}
              secondary
              compact
              onPress={() => setVisibleCount((c) => c + HISTORY_PAGE_DEFAULT)}
            />
          ) : null}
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
    minHeight: 42,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: color.line,
    backgroundColor: color.white,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 6,
  },
  segmentActive: { backgroundColor: color.soft, borderColor: color.accent },
  segmentText: { ...type.label, fontSize: 13, color: color.muted },
  segmentTextActive: { color: color.accent },
  dateRow: { flexDirection: 'row', gap: 10 },
  dateField: { flex: 1 },
  logListWrap: { gap: 8 },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  sectionHeader: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', marginTop: 4 },
  sectionMeta: { ...type.caption, color: color.muted },
  visitedList: { gap: 8 },
  visitedCard: { paddingVertical: 12, gap: 4 },
  visitedName: { ...type.action, color: color.ink },
  visitedMeta: { ...type.caption, color: color.muted },
});
