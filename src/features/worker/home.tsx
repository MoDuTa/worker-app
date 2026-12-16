import { router } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, TouchableOpacity, View } from 'react-native';
import { getCurrentActiveStop, isActiveStopStatus, remainingCapacity, totalLoad } from './engine';
import { extractStopBadges } from './route';
import { openWorkerScreen, useClock, useWorker } from './session';
import { MAX_TRUCK_CAPACITY, type RouteStop } from './types';
import { type } from './typography';
import { Button, Chip, color, Copy, Empty, Icon, Page, Surface, TextLine } from './ui';

function formatElapsed(ms: number) {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  return [h, m, s].map((v) => String(v).padStart(2, '0')).join(':');
}

export function HomeTabScreen() {
  const {
    state,
    storageError,
    driver,
    center,
    unreadAlertsCount,
    startWorkSession,
    endWorkSession,
    selectWorkLocation,
    requestCenterReturn,
  } = useWorker();
  const active = !!state.session?.active;
  const now = useClock(active);
  const [sessionError, setSessionError] = useState('');

  const normalCount = state.load.normalBikes.length;
  const faultCount = state.load.faultBikes.length;
  const usedCount = totalLoad(state.load);
  const freeCount = remainingCapacity(state.load);
  const elapsed = active && state.session ? formatElapsed(now - state.session.startedAt) : '00:00:00';

  const startOfDay = new Date();
  startOfDay.setHours(0, 0, 0, 0);
  const todayLogs = state.logs.filter(
    (log) => log.status === 'confirmed' && log.driverId === (driver?.id ?? '') && log.timestamp >= startOfDay.getTime(),
  );
  const todayStats = {
    normalPickup: todayLogs.filter((l) => l.action === 'normal_pickup' || l.action === 'center_load_normal').length,
    normalDeploy: todayLogs.filter((l) => l.action === 'normal_deploy' || l.action === 'initial_dock').length,
    faultPickup: todayLogs.filter((l) => l.action === 'fault_pickup' || l.action === 'fault_found').length,
    centerReturn: todayLogs.filter((l) => l.action === 'center_unload_fault' || l.action === 'center_unload_normal').length,
  };

  const latestUnread = state.alerts.find((a) => !a.read);
  const remainingStops = (state.routePlan?.stops ?? []).filter((s) => isActiveStopStatus(s.status));
  const nextStop = getCurrentActiveStop(state.routePlan);

  function handleSessionToggle() {
    setSessionError('');
    if (!active) {
      const res = startWorkSession();
      if (!res.ok) {
        setSessionError(res.reason);
      }
      return;
    }
    const res = endWorkSession();
    if (!res.ok) {
      setSessionError(res.reason);
    }
  }

  function openStopInQr(stop: RouteStop) {
    selectWorkLocation(stop.targetType, stop.targetId, 'manual');
    router.navigate('/(tabs)/qr');
  }

  return (
    <Page
      title={driver ? `${driver.name} 기사님` : '현장 업무 홈'}
      subtitle={`${center.name} · ${center.regions.join('·')}`}
      tab
      headerRight={
        <View style={styles.headerActions}>
          <TouchableOpacity
            activeOpacity={0.78}
            accessibilityRole="button"
            accessibilityLabel={`알림 ${unreadAlertsCount}건`}
            onPress={() => openWorkerScreen('notifications')}
            style={styles.iconBtn}>
            <Icon name="bolt" size={20} tint={unreadAlertsCount > 0 ? color.amber : color.muted} />
            {unreadAlertsCount > 0 ? (
              <View style={styles.badge}>
                <Copy style={styles.badgeText}>{unreadAlertsCount > 9 ? '9+' : unreadAlertsCount}</Copy>
              </View>
            ) : null}
          </TouchableOpacity>
          <TouchableOpacity
            activeOpacity={0.78}
            accessibilityRole="button"
            accessibilityLabel="내 정보 및 설정"
            onPress={() => openWorkerScreen('profile')}
            style={styles.iconBtn}>
            <Icon name="user" size={20} tint={color.accent} />
          </TouchableOpacity>
        </View>
      }>
      {latestUnread ? (
        <TouchableOpacity
          activeOpacity={0.82}
          accessibilityRole="button"
          onPress={() => openWorkerScreen('notifications')}
          style={[
            styles.alertBanner,
            latestUnread.type === 'urgent_fault' && styles.alertBannerDanger,
            latestUnread.type === 'citizen_surge' && styles.alertBannerAmber,
          ]}>
          <View style={styles.rowBetween}>
            <Chip
              tone={
                latestUnread.type === 'urgent_fault'
                  ? 'red'
                  : latestUnread.type === 'citizen_surge' || latestUnread.type === 'ai_warning'
                    ? 'amber'
                    : 'green'
              }>
              {latestUnread.type === 'urgent_fault'
                ? '긴급 고장'
                : latestUnread.type === 'citizen_surge'
                  ? '동선 변경'
                  : '알림'}
            </Chip>
            <Copy style={styles.sectionLink}>보기 ›</Copy>
          </View>
          <Copy numberOfLines={1} style={styles.alertTitle}>
            {latestUnread.title}
          </Copy>
        </TouchableOpacity>
      ) : null}

      {storageError ? (
        <Surface style={styles.uncertainBanner}>
          <Chip tone="red">로컬 저장 상태 보호 중</Chip>
          <Copy style={styles.offlineHint}>{storageError}</Copy>
        </Surface>
      ) : null}

      {state.isOffline ? (
        <Surface style={styles.uncertainBanner}>
          <View style={styles.rowBetween}>
            <Chip tone="red">네트워크 오프라인</Chip>
            <TouchableOpacity activeOpacity={0.75} onPress={() => router.navigate('/(tabs)/qr')}>
              <Copy style={styles.dangerLink}>상태 확인 ›</Copy>
            </TouchableOpacity>
          </View>
          <Copy style={styles.offlineHint}>오프라인 상태에서는 QR 작업 처리와 동선 갱신이 제한됩니다.</Copy>
        </Surface>
      ) : null}

      {state.uncertainRequests.length > 0 ? (
        <Surface style={styles.uncertainBanner}>
          <View style={styles.rowBetween}>
            <Chip tone="red">QR 응답 확인 필요 {state.uncertainRequests.length}건</Chip>
            <TouchableOpacity activeOpacity={0.75} onPress={() => router.navigate('/(tabs)/qr')}>
              <Copy style={styles.dangerLink}>재조회 ›</Copy>
            </TouchableOpacity>
          </View>
        </Surface>
      ) : null}

      {/* Work Session & Truck Load Hero Card */}
      <View style={[styles.hero, !active && styles.heroIdle]}>
        <View style={styles.rowBetween}>
          <View style={[styles.statusPill, !active && styles.statusPillIdle]}>
            <View style={[styles.statusDot, active ? styles.statusDotOn : styles.statusDotOff]} />
            <Copy style={[styles.statusText, !active && styles.statusTextIdle]}>
              {active ? `업무 중 · ${elapsed}` : '업무 대기'}
            </Copy>
          </View>
          <Copy style={[styles.capacityMeta, !active && styles.capacityMetaIdle]}>
            여유 {freeCount}대
          </Copy>
        </View>

        <View style={styles.loadNumbers}>
          <Copy style={[styles.loadBig, !active && styles.loadBigIdle]}>
            {usedCount}
            <Copy style={[styles.loadSlash, !active && styles.loadSlashIdle]}> / {MAX_TRUCK_CAPACITY}대</Copy>
          </Copy>
          <Copy style={[styles.loadCaption, !active && styles.loadCaptionIdle]}>
            정상 {normalCount}대 · 고장 {faultCount}대 적재 중
          </Copy>
        </View>

        <View style={[styles.barTrack, !active && styles.barTrackIdle]}>
          {normalCount > 0 ? <View style={[styles.barSegmentNormal, { flex: normalCount }]} /> : null}
          {faultCount > 0 ? <View style={[styles.barSegmentFault, { flex: faultCount }]} /> : null}
          {freeCount > 0 ? <View style={{ flex: freeCount }} /> : null}
        </View>

        {sessionError ? <Copy style={styles.heroError}>{sessionError}</Copy> : null}

        <View style={styles.heroButtons}>
          <TouchableOpacity
            activeOpacity={0.8}
            accessibilityRole="button"
            onPress={handleSessionToggle}
            style={[styles.heroPrimaryBtn, active && styles.heroEndBtn]}>
            <Icon name={active ? 'lock' : 'bolt'} size={18} tint={active ? color.white : color.accent} />
            <Copy style={[styles.heroPrimaryText, active && styles.heroEndText]}>
              {active ? '업무 종료' : '업무 시작'}
            </Copy>
          </TouchableOpacity>
          {active ? (
            <TouchableOpacity
              activeOpacity={0.8}
              accessibilityRole="button"
              onPress={() => router.navigate('/(tabs)/qr')}
              style={styles.heroSecondaryBtn}>
              <Icon name="scan" size={18} tint={color.white} />
              <Copy style={styles.heroSecondaryText}>QR 스캔</Copy>
            </TouchableOpacity>
          ) : null}
        </View>
      </View>

      {faultCount > 0 ? (
        <Surface style={styles.faultNotice}>
          <View style={styles.rowBetween}>
            <Chip tone="red">고장 {faultCount}대 적재 · 센터 전용 하차</Chip>
            <TouchableOpacity
              activeOpacity={0.75}
              onPress={() => {
                requestCenterReturn();
                router.navigate('/(tabs)/map');
              }}>
              <Copy style={styles.dangerLink}>센터 복귀 ›</Copy>
            </TouchableOpacity>
          </View>
        </Surface>
      ) : null}

      {/* Single Next Stop Card (Full bus route lives ONLY on the 동선 tab) */}
      <View style={styles.sectionHeader}>
        <TextLine kind="heading">지금 갈 곳</TextLine>
        <TouchableOpacity activeOpacity={0.75} onPress={() => router.navigate('/(tabs)/map')}>
          <Copy style={styles.sectionLink}>
            전체 노선({remainingStops.length}곳) ›
          </Copy>
        </TouchableOpacity>
      </View>

      {!active ? (
        <Empty
          title="업무를 시작해 주세요"
          description="업무를 시작하면 현재 위치와 재고 기준으로 다음 방문지가 배정됩니다."
        />
      ) : !nextStop ? (
        <Empty
          title="남은 추천 방문지가 없어요"
          description="동선 탭에서 전체 노선 상태를 확인하거나 센터 복귀를 추가할 수 있어요."
        />
      ) : (
        <Surface style={styles.nextCard}>
          <View style={styles.rowBetween}>
            <View style={styles.chipRow}>
              <Chip tone="green">
                {nextStop.targetType === 'center' ? '종점 · 센터' : nextStop.status === 'in_progress' ? '작업 중' : '1번 정류장'}
              </Chip>
              {nextStop.urgent ? <Chip tone="red">우선</Chip> : null}
              {nextStop.isImminentArrival ? <Chip tone="blue">500m 도착 임박</Chip> : null}
              {nextStop.linkedReports?.length ? <Chip tone="amber">신고 {nextStop.linkedReports.length}건</Chip> : null}
            </View>
            <Copy style={styles.nextEta}>약 {nextStop.etaMinutes}분 · {nextStop.distanceKm}km</Copy>
          </View>

          <View style={styles.nextCopy}>
            <Copy style={styles.nextTitle}>{nextStop.targetName}</Copy>
            <Copy style={styles.nextSub}>{nextStop.address}</Copy>
          </View>

          <View style={styles.badgeRow}>
            {extractStopBadges(nextStop).map((b) => (
              <View
                key={b.key}
                style={[
                  styles.qtyPill,
                  b.tone === 'amber' && styles.qtyAmber,
                  b.tone === 'blue' && styles.qtyBlue,
                  b.tone === 'red' && styles.qtyRed,
                  b.tone === 'green' && styles.qtyGreen,
                ]}>
                <Copy
                  style={[
                    styles.qtyText,
                    b.tone === 'amber' && { color: color.amber },
                    b.tone === 'blue' && { color: color.blue },
                    b.tone === 'red' && { color: color.danger },
                    b.tone === 'green' && { color: color.accent },
                  ]}>
                  {b.label} {b.countText}
                </Copy>
              </View>
            ))}
          </View>

          <View style={styles.nextActions}>
            <Button
              title="QR 작업"
              icon="scan"
              compact
              style={styles.flexBtn}
              onPress={() => openStopInQr(nextStop)}
            />
            <Button
              title="전체 동선 보기"
              icon="pin"
              secondary
              compact
              style={styles.flexBtn}
              onPress={() => router.navigate('/(tabs)/map')}
            />
          </View>
        </Surface>
      )}

      {/* Today's Performance Summary */}
      <View style={styles.sectionHeader}>
        <TextLine kind="heading">오늘 실적</TextLine>
        <TouchableOpacity activeOpacity={0.75} onPress={() => router.navigate('/(tabs)/history')}>
          <Copy style={styles.sectionLink}>이력 ›</Copy>
        </TouchableOpacity>
      </View>

      <View style={styles.metricGrid}>
        <View style={styles.metricCard}>
          <Copy style={styles.metricLabel}>정상 회수</Copy>
          <Copy style={styles.metricValue}>{todayStats.normalPickup}</Copy>
        </View>
        <View style={styles.metricCard}>
          <Copy style={styles.metricLabel}>정상 배치</Copy>
          <Copy style={styles.metricValue}>{todayStats.normalDeploy}</Copy>
        </View>
        <View style={styles.metricCard}>
          <Copy style={styles.metricLabel}>고장 회수</Copy>
          <Copy style={[styles.metricValue, todayStats.faultPickup > 0 && { color: color.danger }]}>
            {todayStats.faultPickup}
          </Copy>
        </View>
        <View style={styles.metricCard}>
          <Copy style={styles.metricLabel}>센터 반납</Copy>
          <Copy style={styles.metricValue}>{todayStats.centerReturn}</Copy>
        </View>
      </View>
    </Page>
  );
}

const styles = StyleSheet.create({
  headerActions: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  iconBtn: {
    width: 42,
    height: 42,
    borderRadius: 13,
    backgroundColor: color.white,
    borderWidth: 1,
    borderColor: color.line,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badge: {
    position: 'absolute',
    top: -4,
    right: -4,
    minWidth: 18,
    height: 18,
    borderRadius: 9,
    paddingHorizontal: 4,
    backgroundColor: color.danger,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeText: { ...type.caption, fontSize: 10, lineHeight: 13, color: color.white, fontVariant: ['tabular-nums'] },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  chipRow: { flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' },
  alertBanner: {
    backgroundColor: color.white,
    borderWidth: 1,
    borderColor: color.line,
    borderRadius: 14,
    padding: 12,
    gap: 5,
  },
  alertBannerDanger: { backgroundColor: color.dangerBg, borderColor: '#E9B8BE' },
  alertBannerAmber: { backgroundColor: color.amberBg, borderColor: '#F0D89A' },
  alertTitle: { ...type.label, color: color.ink },
  uncertainBanner: { backgroundColor: color.dangerBg, borderColor: '#E9B8BE', paddingVertical: 11 },
  offlineHint: { ...type.caption, color: color.ink },
  dangerLink: { ...type.label, fontSize: 13, color: color.danger },
  hero: {
    backgroundColor: color.accent,
    borderRadius: 22,
    padding: 18,
    gap: 12,
  },
  heroIdle: { backgroundColor: color.white, borderWidth: 1, borderColor: color.line },
  statusPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    backgroundColor: '#FFFFFF20',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 10,
  },
  statusPillIdle: { backgroundColor: color.soft },
  statusDot: { width: 8, height: 8, borderRadius: 4 },
  statusDotOn: { backgroundColor: '#8DF2C4' },
  statusDotOff: { backgroundColor: color.muted },
  statusText: { ...type.label, fontSize: 13, color: color.white, fontVariant: ['tabular-nums'] },
  statusTextIdle: { color: color.accent },
  capacityMeta: { ...type.caption, color: '#CDE7DC', fontVariant: ['tabular-nums'] },
  capacityMetaIdle: { color: color.muted },
  loadNumbers: { gap: 2 },
  loadBig: { ...type.amount, color: color.white, fontSize: 36, lineHeight: 44 },
  loadBigIdle: { color: color.ink },
  loadSlash: { ...type.heading, color: '#C6E4D7', fontSize: 19 },
  loadSlashIdle: { color: color.muted },
  loadCaption: { ...type.caption, color: '#DDF0E7' },
  loadCaptionIdle: { color: color.muted },
  barTrack: {
    height: 9,
    borderRadius: 5,
    backgroundColor: '#FFFFFF28',
    flexDirection: 'row',
    overflow: 'hidden',
    gap: 2,
  },
  barTrackIdle: { backgroundColor: color.bg },
  barSegmentNormal: { backgroundColor: '#9CEAC5', borderRadius: 4 },
  barSegmentFault: { backgroundColor: '#FFB0B8', borderRadius: 4 },
  heroError: { ...type.label, color: '#FFD4D8' },
  heroButtons: { flexDirection: 'row', gap: 9 },
  heroPrimaryBtn: {
    flex: 1,
    minHeight: 46,
    borderRadius: 12,
    backgroundColor: color.white,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
  },
  heroEndBtn: { backgroundColor: '#FFFFFF24', borderWidth: 1, borderColor: '#FFFFFF45' },
  heroPrimaryText: { ...type.action, color: color.accent },
  heroEndText: { color: color.white },
  heroSecondaryBtn: {
    flex: 1,
    minHeight: 46,
    borderRadius: 12,
    backgroundColor: '#122E28',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
  },
  heroSecondaryText: { ...type.action, color: color.white },
  faultNotice: { backgroundColor: color.dangerBg, borderColor: '#E9B8BE', paddingVertical: 11 },
  sectionHeader: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', marginTop: 4 },
  sectionLink: { ...type.label, fontSize: 13, color: color.accent },
  nextCard: { borderColor: color.accent, borderWidth: 1.5, gap: 11 },
  nextEta: { ...type.caption, color: color.accent, fontVariant: ['tabular-nums'] },
  nextCopy: { gap: 2 },
  nextTitle: { ...type.heading, color: color.ink },
  nextSub: { ...type.caption, color: color.muted },
  badgeRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 7 },
  qtyPill: { borderRadius: 10, borderWidth: 1, paddingHorizontal: 10, paddingVertical: 6 },
  qtyText: { ...type.label, fontSize: 13, lineHeight: 18, fontVariant: ['tabular-nums'] },
  qtyAmber: { backgroundColor: color.amberBg, borderColor: '#F0D89A' },
  qtyBlue: { backgroundColor: color.blueBg, borderColor: '#B8D5E6' },
  qtyRed: { backgroundColor: color.dangerBg, borderColor: '#E9B8BE' },
  qtyGreen: { backgroundColor: color.soft, borderColor: '#B8DAC6' },
  nextActions: { flexDirection: 'row', gap: 8 },
  flexBtn: { flex: 1 },
  metricGrid: { flexDirection: 'row', gap: 8 },
  metricCard: {
    flex: 1,
    backgroundColor: color.white,
    borderWidth: 1,
    borderColor: color.line,
    borderRadius: 14,
    paddingVertical: 12,
    paddingHorizontal: 8,
    alignItems: 'center',
    gap: 3,
  },
  metricLabel: { ...type.caption, fontSize: 12, color: color.muted, textAlign: 'center' },
  metricValue: { ...type.heading, color: color.ink, fontVariant: ['tabular-nums'] },
});
