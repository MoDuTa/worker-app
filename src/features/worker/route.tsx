import { router } from 'expo-router';
import { useMemo, useState } from 'react';
import { Linking, Platform, StyleSheet, TouchableOpacity, View } from 'react-native';
import { buildServerRoutePlan, totalLoad } from './engine';
import { openWorkerScreen, useWorker } from './session';
import { MAX_TRUCK_CAPACITY, type RouteStop, type Station } from './types';
import { type } from './typography';
import { Button, Chip, color, Copy, Icon, Page } from './ui';

function openDirections(name: string, latitude: number, longitude: number) {
  const encoded = encodeURIComponent(name);
  const url =
    Platform.OS === 'ios'
      ? `http://maps.apple.com/?daddr=${latitude},${longitude}&q=${encoded}`
      : Platform.OS === 'android'
        ? `geo:${latitude},${longitude}?q=${latitude},${longitude}(${encoded})`
        : `https://www.openstreetmap.org/directions?to=${latitude}%2C${longitude}`;
  void Linking.openURL(url).catch(() => undefined);
}

export type QuantityBadgeItem = {
  key: string;
  label: string;
  countText: string;
  progressText?: string;
  tone: 'amber' | 'blue' | 'red' | 'green';
};

export function extractStopBadges(stop: RouteStop): QuantityBadgeItem[] {
  const items: QuantityBadgeItem[] = [];
  const { recommended: r, actual: a } = stop;
  const started = stop.status === 'in_progress' || stop.status === 'completed';

  if (r.normalPickup > 0) {
    items.push({
      key: 'normalPickup',
      label: '정상 회수',
      countText: `${r.normalPickup}대`,
      progressText: started ? `${a.normalPickup}/${r.normalPickup}` : undefined,
      tone: 'amber',
    });
  }
  if (r.normalDeploy > 0) {
    items.push({
      key: 'normalDeploy',
      label: '정상 배치',
      countText: `${r.normalDeploy}대`,
      progressText: started ? `${a.normalDeploy}/${r.normalDeploy}` : undefined,
      tone: 'blue',
    });
  }
  if (r.faultPickup > 0) {
    items.push({
      key: 'faultPickup',
      label: '고장 회수',
      countText: `${r.faultPickup}대`,
      progressText: started ? `${a.faultPickup}/${r.faultPickup}` : undefined,
      tone: 'red',
    });
  }
  if (r.centerUnloadFault > 0) {
    items.push({
      key: 'centerUnloadFault',
      label: '고장 하차',
      countText: `${r.centerUnloadFault}대`,
      progressText: started ? `${a.centerUnloadFault}/${r.centerUnloadFault}` : undefined,
      tone: 'red',
    });
  }
  if (r.centerUnloadNormal > 0) {
    items.push({
      key: 'centerUnloadNormal',
      label: '정상 하차',
      countText: `${r.centerUnloadNormal}대`,
      progressText: started ? `${a.centerUnloadNormal}/${r.centerUnloadNormal}` : undefined,
      tone: 'green',
    });
  }
  if (r.centerLoadNormal > 0) {
    items.push({
      key: 'centerLoadNormal',
      label: '정상 상차',
      countText: `${r.centerLoadNormal}대`,
      progressText: started ? `${a.centerLoadNormal}/${r.centerLoadNormal}` : undefined,
      tone: 'green',
    });
  }
  return items;
}

export function RouteTabScreen() {
  const {
    state,
    driver,
    center,
    centerStations,
    startWorkSession,
    requestCenterReturn,
    selectWorkLocation,
    finishCurrentStop,
  } = useWorker();
  const [notice, setNotice] = useState('');

  const sessionActive = !!state.session?.active;

  const plan = useMemo(() => {
    if (state.routePlan) return state.routePlan;
    return buildServerRoutePlan({
      previousPlan: null,
      center,
      driverId: driver?.id ?? 'driver-01',
      stations: state.stations,
      load: state.load,
      origin: state.gpsCoordinate ?? state.lastQrLocation?.coordinate ?? center,
      skippedIds: state.skippedStopIds,
    });
  }, [
    center,
    driver?.id,
    state.gpsCoordinate,
    state.lastQrLocation?.coordinate,
    state.load,
    state.routePlan,
    state.skippedStopIds,
    state.stations,
  ]);

  const stops = plan.stops;
  const activeStops = stops.filter((s) => s.status !== 'completed');
  const currentStopId = activeStops[0]?.id;
  const totalEta = activeStops.reduce((sum, s) => sum + s.etaMinutes, 0);

  const currentNormal = state.load.normalBikes.length;
  const currentFault = state.load.faultBikes.length;
  const currentTotal = totalLoad(state.load);

  const projectedByStop = useMemo(() => {
    const map = new Map<string, { normal: number; fault: number }>();
    let simNormal = currentNormal;
    let simFault = currentFault;
    for (const stop of stops) {
      if (stop.status === 'completed') {
        map.set(stop.id, { normal: currentNormal, fault: currentFault });
        continue;
      }
      const remPickup = Math.max(0, stop.recommended.normalPickup - stop.actual.normalPickup);
      const remDeploy = Math.max(0, stop.recommended.normalDeploy - stop.actual.normalDeploy);
      const remFaultPickup = Math.max(0, stop.recommended.faultPickup - stop.actual.faultPickup);
      const remUnloadFault = Math.max(0, stop.recommended.centerUnloadFault - stop.actual.centerUnloadFault);
      const remUnloadNormal = Math.max(0, stop.recommended.centerUnloadNormal - stop.actual.centerUnloadNormal);
      const remLoadNormal = Math.max(0, stop.recommended.centerLoadNormal - stop.actual.centerLoadNormal);

      simNormal = Math.max(0, Math.min(MAX_TRUCK_CAPACITY, simNormal + remPickup + remLoadNormal - remDeploy - remUnloadNormal));
      simFault = Math.max(0, Math.min(MAX_TRUCK_CAPACITY - simNormal, simFault + remFaultPickup - remUnloadFault));
      map.set(stop.id, { normal: simNormal, fault: simFault });
    }
    return map;
  }, [currentFault, currentNormal, stops]);

  function stationFor(stop: RouteStop): Station | undefined {
    return stop.targetType === 'station' ? centerStations.find((s) => s.id === stop.targetId) : undefined;
  }

  function openStopDetail(stop: RouteStop) {
    if (stop.targetType === 'center') {
      openDirections(center.name, center.latitude, center.longitude);
      return;
    }
    openWorkerScreen('station', { id: stop.targetId });
  }

  function handleOpenQr(stop: RouteStop) {
    selectWorkLocation(stop.targetType, stop.targetId, 'manual');
    router.navigate('/(tabs)/qr');
  }

  function handleFinishStop(stop: RouteStop) {
    setNotice('');
    const res = finishCurrentStop(stop.id);
    if (!res.ok) {
      setNotice(res.reason);
    } else {
      setNotice(`${stop.targetName} 방문을 완료했습니다.`);
    }
  }

  return (
    <Page
      title="추천 동선"
      subtitle={`${center.name} · ${center.regions.join('·')}`}
      tab
      headerRight={
        <TouchableOpacity
          activeOpacity={0.78}
          accessibilityRole="button"
          accessibilityLabel="대여소 검색"
          onPress={() => openWorkerScreen('search')}
          style={styles.iconBtn}>
          <Icon name="search" size={19} tint={color.accent} />
        </TouchableOpacity>
      }>
      {/* Single-line Compact Status Strip */}
      <View style={styles.statusBar}>
        <View style={styles.statusInfo}>
          <Copy style={styles.statusPrimary}>
            남은 {activeStops.length}곳 · 약 {totalEta}분
          </Copy>
          <Copy style={styles.statusMeta}>
            적재 {currentTotal}/{MAX_TRUCK_CAPACITY}대
            {currentFault > 0 ? ` (고장 ${currentFault})` : ''}
          </Copy>
        </View>
        {sessionActive ? (
          <TouchableOpacity
            activeOpacity={0.78}
            accessibilityRole="button"
            onPress={() => {
              requestCenterReturn();
              setNotice(`${center.name} 복귀가 노선에 반영되었습니다.`);
            }}
            style={styles.centerPill}>
            <Copy style={styles.centerPillText}>센터 복귀</Copy>
          </TouchableOpacity>
        ) : (
          <TouchableOpacity
            activeOpacity={0.78}
            accessibilityRole="button"
            onPress={startWorkSession}
            style={styles.startPill}>
            <Copy style={styles.startPillText}>업무 시작</Copy>
          </TouchableOpacity>
        )}
      </View>

      {notice ? (
        <View accessibilityLiveRegion="polite" style={styles.noticeBanner}>
          <Copy style={styles.noticeText}>{notice}</Copy>
        </View>
      ) : null}

      {/* Clean Vertical Bus Route Diagram */}
      <View style={styles.routeDiagram}>
        {stops.map((stop, index) => {
          const isCompleted = stop.status === 'completed';
          const isCurrent = stop.id === currentStopId;
          const isCenter = stop.targetType === 'center';
          const isFirst = index === 0;
          const isLast = index === stops.length - 1;
          const station = stationFor(stop);
          const badges = extractStopBadges(stop);
          const projected = projectedByStop.get(stop.id);
          const projectedTotal = projected ? projected.normal + projected.fault : currentTotal;

          const topRailDone = isCompleted || isCurrent;
          const bottomRailDone = isCompleted;

          // Completed stop: slim 1-line compact row
          if (isCompleted) {
            const doneSummary = badges.map((b) => `${b.label} ${b.countText}`).join(' · ');
            return (
              <View key={stop.id} style={styles.doneRow}>
                <View style={styles.railCol}>
                  <View style={[styles.railSegment, styles.railDoneTop, isFirst && { opacity: 0 }]} />
                  <View style={[styles.stopNode, styles.stopNodeDone]}>
                    <Icon name="check" size={13} tint={color.white} />
                  </View>
                  {!isLast ? <View style={[styles.railSegment, styles.railDone, { flex: 1 }]} /> : <View style={{ flex: 1 }} />}
                </View>
                <View style={styles.doneContent}>
                  <Copy style={styles.doneName}>{stop.targetName}</Copy>
                  <Copy style={styles.doneSummary}>{doneSummary ? `${doneSummary} 완료` : '방문 완료'}</Copy>
                </View>
              </View>
            );
          }

          return (
            <View key={stop.id} style={styles.stopRow}>
              {/* Left Vertical Bus-Route Rail + Stop Node */}
              <View style={styles.railCol}>
                <View
                  style={[
                    styles.railSegment,
                    styles.railTop,
                    isFirst ? { opacity: 0 } : topRailDone ? styles.railDone : styles.railUpcoming,
                  ]}
                />

                <View style={[styles.stopNodeOuter, isCurrent && styles.stopNodeHalo]}>
                  <View
                    style={[
                      styles.stopNode,
                      isCurrent && styles.stopNodeCurrent,
                      !isCurrent && isCenter && styles.stopNodeCenter,
                    ]}>
                    <Copy
                      style={[
                        styles.stopNodeText,
                        (isCurrent || isCenter) && styles.stopNodeTextLight,
                      ]}>
                      {isCenter ? '종' : stop.order}
                    </Copy>
                  </View>
                </View>

                {!isLast ? (
                  <View
                    style={[
                      styles.railSegment,
                      styles.railBottom,
                      bottomRailDone ? styles.railDone : styles.railUpcoming,
                    ]}
                  />
                ) : (
                  <View style={styles.railBottomEmpty} />
                )}
              </View>

              {/* Right Bus Stop Card */}
              <View style={[styles.stopCard, isCurrent && styles.stopCardCurrent]}>
                <TouchableOpacity
                  activeOpacity={0.78}
                  accessibilityRole="button"
                  onPress={() => openStopDetail(stop)}
                  style={styles.cardTouchable}>
                  <View style={styles.cardTopRow}>
                    <View style={styles.titleRow}>
                      <Copy style={styles.stopName}>{stop.targetName}</Copy>
                      {isCurrent ? <Chip tone="green">현재</Chip> : null}
                      {!isCurrent && isCenter ? <Chip tone="blue">종점</Chip> : null}
                      {stop.urgent && !isCurrent ? <Chip tone="red">우선</Chip> : null}
                    </View>
                    <View style={styles.etaCluster}>
                      <Copy style={styles.etaText}>{stop.etaMinutes}분</Copy>
                      {!isCurrent ? <Icon name="arrow" size={14} tint={color.muted} /> : null}
                    </View>
                  </View>

                  {/* Pickup / Deploy Quantity Badges */}
                  <View style={styles.qtyRow}>
                    {badges.map((b) => (
                      <View
                        key={b.key}
                        style={[
                          styles.qtyBadge,
                          b.tone === 'amber' && styles.qtyAmber,
                          b.tone === 'blue' && styles.qtyBlue,
                          b.tone === 'red' && styles.qtyRed,
                          b.tone === 'green' && styles.qtyGreen,
                        ]}>
                        <Copy
                          style={[
                            styles.qtyLabel,
                            b.tone === 'amber' && { color: color.amber },
                            b.tone === 'blue' && { color: color.blue },
                            b.tone === 'red' && { color: color.danger },
                            b.tone === 'green' && { color: color.accent },
                          ]}>
                          {b.label}
                        </Copy>
                        <Copy
                          style={[
                            styles.qtyCount,
                            b.tone === 'amber' && { color: color.amber },
                            b.tone === 'blue' && { color: color.blue },
                            b.tone === 'red' && { color: color.danger },
                            b.tone === 'green' && { color: color.accent },
                          ]}>
                          {b.countText}
                        </Copy>
                        {b.progressText ? <Copy style={styles.qtyProgress}>({b.progressText})</Copy> : null}
                      </View>
                    ))}
                  </View>

                  {/* One Concise Meta Line */}
                  <Copy style={styles.metaLine}>
                    {station
                      ? `재고 ${station.normalBikes}대 (적정 ${station.forecast.min}~${station.forecast.max}) → 작업 후 ${projectedTotal}/${MAX_TRUCK_CAPACITY}대`
                      : `고장 자전거 정비 구역 하차 → 작업 후 ${projectedTotal}/${MAX_TRUCK_CAPACITY}대`}
                  </Copy>
                </TouchableOpacity>

                {/* Action buttons ONLY on the current stop */}
                {isCurrent ? (
                  <View style={styles.currentActions}>
                    <Button
                      title="QR 작업"
                      icon="scan"
                      compact
                      style={styles.flexBtn}
                      onPress={() => handleOpenQr(stop)}
                    />
                    {sessionActive ? (
                      <Button
                        title="방문 완료"
                        icon="check"
                        secondary
                        compact
                        style={styles.flexBtn}
                        onPress={() => handleFinishStop(stop)}
                      />
                    ) : null}
                  </View>
                ) : null}
              </View>
            </View>
          );
        })}
      </View>

      <Copy style={styles.footerHint}>
        예정 정류장을 누르면 대여소 상세·길 안내·건너뛰기를 사용할 수 있어요.
      </Copy>
    </Page>
  );
}

const styles = StyleSheet.create({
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
  statusBar: {
    backgroundColor: color.white,
    borderWidth: 1,
    borderColor: color.line,
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 11,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  statusInfo: { flex: 1, minWidth: 0, gap: 1 },
  statusPrimary: { ...type.action, fontSize: 15, lineHeight: 21, color: color.ink, fontVariant: ['tabular-nums'] },
  statusMeta: { ...type.caption, color: color.muted, fontVariant: ['tabular-nums'] },
  centerPill: {
    backgroundColor: color.soft,
    borderRadius: 10,
    paddingHorizontal: 11,
    paddingVertical: 7,
  },
  centerPillText: { ...type.label, fontSize: 13, color: color.accent },
  startPill: {
    backgroundColor: color.accent,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 7,
  },
  startPillText: { ...type.label, fontSize: 13, color: color.white },
  noticeBanner: {
    backgroundColor: color.soft,
    borderRadius: 12,
    paddingHorizontal: 13,
    paddingVertical: 9,
  },
  noticeText: { ...type.caption, color: color.ink },

  // Vertical Bus Route Diagram
  routeDiagram: { gap: 0 },
  railCol: { width: 34, alignItems: 'center' },
  railSegment: { width: 3 },
  railDoneTop: { height: 10, backgroundColor: color.accent },
  railTop: { height: 22 },
  railBottom: { flex: 1, minHeight: 16 },
  railBottomEmpty: { flex: 1 },
  railDone: { backgroundColor: color.accent },
  railUpcoming: { backgroundColor: '#C5DBD0' },

  // Slim completed stop row
  doneRow: { flexDirection: 'row', alignItems: 'stretch' },
  doneContent: {
    flex: 1,
    marginLeft: 10,
    paddingTop: 8,
    paddingBottom: 14,
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    gap: 8,
  },
  doneName: { ...type.label, color: color.muted },
  doneSummary: { ...type.caption, fontSize: 12, color: color.muted },

  stopRow: { flexDirection: 'row', alignItems: 'stretch' },
  stopNodeOuter: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stopNodeHalo: { backgroundColor: color.soft },
  stopNode: {
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: color.white,
    borderWidth: 2.5,
    borderColor: color.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stopNodeDone: { backgroundColor: color.accent, borderColor: color.accent },
  stopNodeCurrent: { backgroundColor: color.accent, borderColor: color.accent },
  stopNodeCenter: { backgroundColor: color.ink, borderColor: color.ink },
  stopNodeText: { ...type.label, fontSize: 12, lineHeight: 15, color: color.accent, fontVariant: ['tabular-nums'] },
  stopNodeTextLight: { color: color.white },

  stopCard: {
    flex: 1,
    marginLeft: 10,
    marginVertical: 5,
    backgroundColor: color.white,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: color.line,
    padding: 13,
    gap: 10,
  },
  stopCardCurrent: {
    borderColor: color.accent,
    borderWidth: 1.75,
    boxShadow: '0 3px 10px rgba(8,100,84,.09)',
  },
  cardTouchable: { gap: 8 },
  cardTopRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  titleRow: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 6 },
  stopName: { ...type.heading, fontSize: 17, lineHeight: 24, color: color.ink },
  etaCluster: { flexDirection: 'row', alignItems: 'center', gap: 4, flexShrink: 0 },
  etaText: { ...type.label, fontSize: 13, color: color.muted, fontVariant: ['tabular-nums'] },

  qtyRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 7 },
  qtyBadge: {
    borderRadius: 10,
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 6,
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 5,
  },
  qtyAmber: { backgroundColor: color.amberBg, borderColor: '#F0D89A' },
  qtyBlue: { backgroundColor: color.blueBg, borderColor: '#B8D5E6' },
  qtyRed: { backgroundColor: color.dangerBg, borderColor: '#E9B8BE' },
  qtyGreen: { backgroundColor: color.soft, borderColor: '#B8DAC6' },
  qtyLabel: { ...type.label, fontSize: 12, lineHeight: 16 },
  qtyCount: { ...type.action, fontSize: 15, lineHeight: 19, fontVariant: ['tabular-nums'] },
  qtyProgress: { ...type.caption, fontSize: 11, lineHeight: 15, color: color.muted, fontVariant: ['tabular-nums'] },

  metaLine: { ...type.caption, fontSize: 12, lineHeight: 17, color: color.muted, fontVariant: ['tabular-nums'] },
  currentActions: { flexDirection: 'row', gap: 8, paddingTop: 2 },
  flexBtn: { flex: 1 },
  footerHint: { ...type.caption, color: color.muted, textAlign: 'center', paddingTop: 4 },
});
