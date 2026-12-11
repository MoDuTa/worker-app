import { CameraView, useCameraPermissions } from 'expo-camera';
import { router, useIsFocused } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Platform, Pressable, StyleSheet, Switch, TouchableOpacity, View } from 'react-native';
import {
  formatActionLabel,
  formatActualSummary,
  formatRecommendedSummary,
  remainingCapacity,
  totalLoad,
  type QrInferenceResult,
} from './engine';
import { useWorker } from './session';
import { MAX_TRUCK_CAPACITY, type BikeRecord, type LocationType, type WorkAction } from './types';
import { type } from './typography';
import { Button, Chip, color, Copy, Field, Icon, Page, Surface, TextLine } from './ui';

type FeedbackBanner = {
  tone: 'green' | 'amber' | 'red';
  title: string;
  detail: string;
};

export function QrTabScreen() {
  const {
    state,
    center,
    centerStations,
    selectWorkLocation,
    inspectQrBike,
    executeQrWork,
    requeryUncertainQr,
    finishCurrentStop,
    toggleSimulateUncertainQr,
  } = useWorker();

  const focused = useIsFocused();
  const [permission, requestPermission] = useCameraPermissions();
  const [cameraFailed, setCameraFailed] = useState(false);
  const [continuousMode, setContinuousMode] = useState(true);
  const [showLocationPicker, setShowLocationPicker] = useState(false);
  const [manualCode, setManualCode] = useState('');
  const [pendingConfirm, setPendingConfirm] = useState<{ bike: BikeRecord; inference: Extract<QrInferenceResult, { kind: 'confirm' }> } | null>(null);
  const [feedback, setFeedback] = useState<FeedbackBanner | null>(null);

  const requestedCamera = useRef(false);
  const lastScanned = useRef<{ code: string; at: number }>({ code: '', at: 0 });
  const cameraActive = focused && !!permission?.granted && !cameraFailed;

  useEffect(() => {
    if (Platform.OS === 'web' || !focused || permission?.status !== 'undetermined' || requestedCamera.current) return;
    requestedCamera.current = true;
    void requestPermission().catch(() => setCameraFailed(true));
  }, [focused, permission?.status, requestPermission]);

  const activeLocType: LocationType =
    state.activeLocation?.type ??
    state.lastQrLocation?.type ??
    state.routePlan?.stops[0]?.targetType ??
    'station';
  const activeLocId: string =
    state.activeLocation?.id ??
    state.lastQrLocation?.id ??
    state.routePlan?.stops[0]?.targetId ??
    centerStations[0]?.id ??
    center.id;
  const activeStation = activeLocType === 'station' ? centerStations.find((s) => s.id === activeLocId) : undefined;
  const activeLocName = activeLocType === 'center' ? center.name : (activeStation?.name ?? '대여소 선택 필요');
  const activeLocSourceLabel =
    state.activeLocation?.source === 'gps_candidate'
      ? 'GPS 도착 후보'
      : state.activeLocation?.source === 'last_qr'
        ? '마지막 QR 위치'
        : '수동 선택';

  const matchingStop = state.routePlan?.stops.find(
    (s) => s.targetType === activeLocType && s.targetId === activeLocId,
  );

  const normalCount = state.load.normalBikes.length;
  const faultCount = state.load.faultBikes.length;
  const usedCount = totalLoad(state.load);
  const freeCount = remainingCapacity(state.load);

  // Quick demo QR tags relevant to the active location + loaded truck bikes
  const quickBikes = useMemo(() => {
    const atLocation = state.bikes
      .filter((b) => b.locationType === activeLocType && b.locationId === activeLocId)
      .slice(0, 6);
    const onTruck = state.bikes.filter(
      (b) => state.load.normalBikes.includes(b.id) || state.load.faultBikes.includes(b.id),
    );
    return { atLocation, onTruck };
  }, [activeLocId, activeLocType, state.bikes, state.load.faultBikes, state.load.normalBikes]);

  const recentLogs = state.logs.slice(0, 5);

  function commitAction(bikeId: string, action: WorkAction, warning?: string) {
    const res = executeQrWork(bikeId, action);
    setPendingConfirm(null);
    if (res.ok) {
      setFeedback({
        tone: warning ? 'amber' : 'green',
        title: `${formatActionLabel(action)} 완료 · ${bikeId}`,
        detail: warning ?? res.message,
      });
      setManualCode('');
    } else if (res.status === 'uncertain') {
      setFeedback({
        tone: 'red',
        title: `응답 불명확 · ${bikeId} (성공 미확정)`,
        detail: res.message,
      });
    } else {
      setFeedback({
        tone: 'red',
        title: '작업을 처리할 수 없어요',
        detail: res.message,
      });
    }
  }

  function processCode(raw: string, fromCamera = false) {
    const now = Date.now();
    const trimmed = raw.trim();
    if (!trimmed) return;
    if (fromCamera && lastScanned.current.code === trimmed && now - lastScanned.current.at < 2400) {
      return;
    }
    lastScanned.current = { code: trimmed, at: now };

    if (!state.session?.active) {
      setFeedback({
        tone: 'amber',
        title: '업무 시작이 필요해요',
        detail: '홈 탭에서 업무를 시작한 뒤 QR 현장 작업을 진행해 주세요.',
      });
      return;
    }

    const { bike, inference, error } = inspectQrBike(trimmed);
    if (error || !bike || !inference) {
      setFeedback({
        tone: 'red',
        title: 'QR 인식 오류',
        detail: error ?? '자전거 정보를 확인하지 못했습니다.',
      });
      return;
    }

    if (inference.kind === 'blocked') {
      setPendingConfirm(null);
      setFeedback({
        tone: 'red',
        title: `${bike.id} 처리 불가`,
        detail: inference.reason,
      });
      return;
    }

    if (inference.kind === 'confirm') {
      setPendingConfirm({ bike, inference });
      setFeedback({
        tone: 'amber',
        title: `${bike.id} 작업 종류 확인 필요`,
        detail: inference.reason,
      });
      return;
    }

    // Unambiguous action
    if (continuousMode) {
      commitAction(bike.id, inference.action, inference.warning);
    } else {
      setPendingConfirm({
        bike,
        inference: {
          kind: 'confirm',
          reason: inference.reason,
          choices: [
            {
              action: inference.action,
              label: `${formatActionLabel(inference.action)} 확정`,
              description: inference.warning ?? inference.reason,
            },
          ],
        },
      });
    }
  }

  function handleFinishStop() {
    if (!matchingStop) return;
    const res = finishCurrentStop(matchingStop.id);
    if (!res.ok) {
      setFeedback({ tone: 'red', title: '방문 종료 보류', detail: res.reason });
    } else {
      setFeedback({
        tone: 'green',
        title: `${matchingStop.targetName} 방문 종료`,
        detail: '미처리 요청을 확인하고 다음 추천 동선을 갱신했어요.',
      });
    }
  }

  return (
    <Page
      title="QR 현장 작업"
      subtitle="자전거 QR을 연속 인식하면 위치와 적재 상태에 따라 작업 종류를 자동 판단합니다."
      tab>
      {!state.session?.active ? (
        <Surface style={styles.idleNotice}>
          <Chip tone="amber">업무 대기 중</Chip>
          <TextLine>QR 작업은 업무 세션이 활성화된 상태에서 기록됩니다.</TextLine>
          <Button title="홈에서 업무 시작하기" icon="bolt" compact onPress={() => router.navigate('/(tabs)')} />
        </Surface>
      ) : null}

      {/* Active Work Location & Load Summary Strip */}
      <Surface>
        <View style={styles.rowBetween}>
          <View style={styles.locTitleBox}>
            <View style={styles.chipRow}>
              <Chip tone={activeLocType === 'center' ? 'blue' : 'green'}>
                {activeLocType === 'center' ? '소속 센터' : '작업 대여소'}
              </Chip>
              <Chip tone="plain">{activeLocSourceLabel}</Chip>
            </View>
            <Copy style={styles.locName}>{activeLocName}</Copy>
          </View>
          <Button
            title={showLocationPicker ? '닫기' : '위치 변경'}
            secondary
            compact
            onPress={() => setShowLocationPicker((v) => !v)}
          />
        </View>

        <View style={styles.loadStrip}>
          <Copy style={styles.loadStripText}>
            적재 <Copy style={styles.loadStripStrong}>{usedCount}/{MAX_TRUCK_CAPACITY}대</Copy> (정상 {normalCount} · 고장 {faultCount}) · 추가 회수 가능{' '}
            <Copy style={styles.loadStripStrong}>{freeCount}대</Copy>
          </Copy>
        </View>

        {matchingStop ? (
          <View style={styles.stopProgressBox}>
            <View style={styles.rowBetween}>
              <Copy style={styles.progressLabel}>권장: {formatRecommendedSummary(matchingStop.recommended)}</Copy>
              <Chip tone={matchingStop.status === 'in_progress' ? 'green' : 'amber'}>
                {matchingStop.status === 'in_progress' ? '작업 시작 확정' : '도착 / 대기'}
              </Chip>
            </View>
            <Copy style={styles.progressActual}>실제 처리: {formatActualSummary(matchingStop.actual)}</Copy>
            <Copy style={styles.progressHint}>권장 수량은 참고 기준이며 물리적 제약 범위 내에서 유연하게 작업할 수 있어요.</Copy>
            <Button
              title="현재 방문 종료 및 동선 갱신"
              icon="check"
              secondary
              compact
              onPress={handleFinishStop}
            />
          </View>
        ) : null}

        {showLocationPicker ? (
          <View style={styles.pickerList}>
            <Copy style={styles.pickerTitle}>작업 위치 수동 선택</Copy>
            <TouchableOpacity
              activeOpacity={0.78}
              style={[styles.pickerItem, activeLocType === 'center' && styles.pickerItemActive]}
              onPress={() => {
                selectWorkLocation('center', center.id, 'manual');
                setShowLocationPicker(false);
                setPendingConfirm(null);
              }}>
              <Copy style={styles.pickerItemName}>{center.name} (소속 센터 · 고장 하차/상·하차)</Copy>
            </TouchableOpacity>
            {centerStations.map((st) => {
              const selected = activeLocType === 'station' && activeLocId === st.id;
              return (
                <TouchableOpacity
                  key={st.id}
                  activeOpacity={0.78}
                  style={[styles.pickerItem, selected && styles.pickerItemActive]}
                  onPress={() => {
                    selectWorkLocation('station', st.id, 'manual');
                    setShowLocationPicker(false);
                    setPendingConfirm(null);
                  }}>
                  <Copy style={styles.pickerItemName}>{st.name}</Copy>
                  <Copy style={styles.pickerItemMeta}>
                    정상 {st.normalBikes} · 고장 {st.faultBikes} · 적정 {st.forecast.min}~{st.forecast.max}
                  </Copy>
                </TouchableOpacity>
              );
            })}
          </View>
        ) : null}
      </Surface>

      {/* Uncertain QR Requests requiring Re-Query (PDF Page 8) */}
      {state.uncertainRequests.length > 0 ? (
        <Surface style={styles.uncertainBox}>
          <Chip tone="red">응답 불명확 · 상태 재조회 필요</Chip>
          {state.uncertainRequests.map((req) => (
            <View key={req.id} style={styles.uncertainItem}>
              <View style={styles.uncertainCopy}>
                <Copy style={styles.uncertainTitle}>
                  {req.bikeId} · {formatActionLabel(req.action)}
                </Copy>
                <Copy style={styles.uncertainDesc}>{req.locationName} · 서버 처리 결과를 아직 확인하지 못했어요.</Copy>
              </View>
              <Button
                title="상태 재조회"
                danger
                compact
                onPress={() => {
                  const res = requeryUncertainQr(req.id);
                  setFeedback({
                    tone: res.ok ? 'green' : 'red',
                    title: res.ok ? '재조회 확인 완료' : '재조회 실패',
                    detail: res.message,
                  });
                }}
              />
            </View>
          ))}
        </Surface>
      ) : null}

      {/* Feedback Banner */}
      {feedback ? (
        <View
          accessibilityLiveRegion="polite"
          style={[
            styles.feedbackBox,
            feedback.tone === 'green' && styles.feedbackGreen,
            feedback.tone === 'amber' && styles.feedbackAmber,
            feedback.tone === 'red' && styles.feedbackRed,
          ]}>
          <Copy
            style={[
              styles.feedbackTitle,
              feedback.tone === 'green' && { color: color.accent },
              feedback.tone === 'amber' && { color: color.amber },
              feedback.tone === 'red' && { color: color.danger },
            ]}>
            {feedback.title}
          </Copy>
          <Copy style={styles.feedbackDetail}>{feedback.detail}</Copy>
        </View>
      ) : null}

      {/* Ambiguous Action Confirmation Card */}
      {pendingConfirm ? (
        <Surface style={styles.confirmCard}>
          <Chip tone="amber">작업 종류 확인 · {pendingConfirm.bike.id}</Chip>
          <TextLine>{pendingConfirm.inference.reason}</TextLine>
          {pendingConfirm.inference.choices.map((choice) => (
            <Button
              key={choice.action}
              title={choice.label}
              icon="check"
              onPress={() => commitAction(pendingConfirm.bike.id, choice.action)}
            />
          ))}
          <Button title="취소" secondary compact onPress={() => setPendingConfirm(null)} />
        </Surface>
      ) : null}

      {/* Camera Scanner Frame (Exact mobile-app rental.tsx style) */}
      <View style={styles.scanner}>
        {cameraActive ? (
          <CameraView
            style={StyleSheet.absoluteFill}
            barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
            onBarcodeScanned={({ data }) => processCode(data, true)}
            onMountError={() => setCameraFailed(true)}
          />
        ) : null}
        <View pointerEvents="none" style={styles.scannerFrame}>
          {!cameraActive ? <Icon name="scan" size={48} tint="white" /> : null}
        </View>
        <View pointerEvents="none" style={styles.scannerBadge}>
          <Copy style={styles.scannerBadgeText}>
            {continuousMode ? '연속 인식 켜짐' : '확인 후 처리 모드'}
          </Copy>
        </View>
      </View>

      {!cameraActive && (permission?.canAskAgain !== false || cameraFailed) ? (
        <Button
          title={cameraFailed ? '카메라 다시 열기' : '카메라 켜기'}
          icon="scan"
          secondary
          onPress={() => {
            if (permission?.granted) {
              setCameraFailed(false);
              return;
            }
            void requestPermission()
              .then(() => setCameraFailed(false))
              .catch(() => setCameraFailed(true));
          }}
        />
      ) : null}

      {/* Scanner Options */}
      <Surface>
        <View style={styles.switchRow}>
          <View style={styles.switchCopy}>
            <Copy style={styles.switchTitle}>연속 인식 자동 처리</Copy>
            <Copy style={styles.switchDesc}>작업 종류가 명확할 때 스캔 즉시 처리하고 다음 QR을 대기합니다.</Copy>
          </View>
          <Switch
            accessibilityLabel="연속 인식 자동 처리"
            value={continuousMode}
            onValueChange={setContinuousMode}
            trackColor={{ false: color.line, true: color.accent }}
          />
        </View>
        <View style={styles.divider} />
        <View style={styles.switchRow}>
          <View style={styles.switchCopy}>
            <Copy style={styles.switchTitle}>네트워크 응답 불명확 시뮬레이션</Copy>
            <Copy style={styles.switchDesc}>실패·불명확 응답 시 성공 표시 없이 재조회 흐름을 검증합니다.</Copy>
          </View>
          <Switch
            accessibilityLabel="네트워크 응답 불명확 시뮬레이션"
            value={state.simulateUncertainQr}
            onValueChange={toggleSimulateUncertainQr}
            trackColor={{ false: color.line, true: color.danger }}
          />
        </View>
      </Surface>

      {/* Manual QR Input */}
      <Field
        label="자전거 번호 직접 입력"
        placeholder="예: MDT-1001 또는 1001"
        value={manualCode}
        autoCapitalize="characters"
        autoCorrect={false}
        onChangeText={setManualCode}
        onSubmitEditing={() => processCode(manualCode)}
      />
      <Button
        title="QR 작업 처리"
        icon="scan"
        disabled={!manualCode.trim()}
        onPress={() => processCode(manualCode)}
      />

      {/* Quick Field QR Simulation Chips */}
      <Surface>
        <TextLine kind="heading">현장 자전거 빠른 스캔 (체험)</TextLine>
        <Copy style={styles.quickSubtitle}>현재 위치({activeLocName}) 보관 자전거</Copy>
        <View style={styles.quickGrid}>
          {quickBikes.atLocation.length ? (
            quickBikes.atLocation.map((bike) => (
              <Pressable
                key={bike.id}
                onPress={() => processCode(bike.id)}
                style={({ pressed }) => [
                  styles.quickChip,
                  bike.status === 'fault' && styles.quickChipFault,
                  pressed && { opacity: 0.72 },
                ]}>
                <Copy style={[styles.quickCode, bike.status === 'fault' && { color: color.danger }]}>
                  {bike.id}
                </Copy>
                <Copy style={[styles.quickTag, bike.status === 'fault' && { color: color.danger }]}>
                  {bike.status === 'fault' ? `고장 · ${bike.faultType ?? '회수'}` : activeLocType === 'center' ? '정상 상차' : '정상 회수'}
                </Copy>
              </Pressable>
            ))
          ) : (
            <Copy style={styles.emptySmall}>이 위치에 등록된 체험 자전거가 없어요.</Copy>
          )}
        </View>

        <Copy style={styles.quickSubtitle}>트럭 적재 중 자전거 ({usedCount}대)</Copy>
        <View style={styles.quickGrid}>
          {quickBikes.onTruck.length ? (
            quickBikes.onTruck.map((bike) => {
              const isFault = state.load.faultBikes.includes(bike.id);
              return (
                <Pressable
                  key={bike.id}
                  onPress={() => processCode(bike.id)}
                  style={({ pressed }) => [
                    styles.quickChip,
                    isFault ? styles.quickChipFault : styles.quickChipTruck,
                    pressed && { opacity: 0.72 },
                  ]}>
                  <Copy style={[styles.quickCode, isFault ? { color: color.danger } : { color: color.blue }]}>
                    {bike.id}
                  </Copy>
                  <Copy style={[styles.quickTag, isFault ? { color: color.danger } : { color: color.blue }]}>
                    {isFault
                      ? activeLocType === 'center'
                        ? '고장 센터 하차'
                        : '고장 (센터만 하차)'
                      : activeLocType === 'center'
                        ? '정상 센터 하차'
                        : '정상 배치'}
                  </Copy>
                </Pressable>
              );
            })
          ) : (
            <Copy style={styles.emptySmall}>현재 트럭에 적재된 자전거가 없습니다.</Copy>
          )}
        </View>
      </Surface>

      {/* Recent QR Results */}
      {recentLogs.length > 0 ? (
        <Surface>
          <TextLine kind="heading">최근 QR 처리 결과</TextLine>
          {recentLogs.map((log) => (
            <View key={log.id} style={styles.logRow}>
              <View style={styles.logLeft}>
                <Copy style={styles.logBike}>
                  {log.bikeId} · {formatActionLabel(log.action)}
                </Copy>
                <Copy style={styles.logMeta}>
                  {log.locationName} · {new Date(log.timestamp).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
                </Copy>
              </View>
              <Chip tone={log.action === 'fault_pickup' || log.action === 'center_unload_fault' ? 'red' : 'green'}>
                완료
              </Chip>
            </View>
          ))}
        </Surface>
      ) : null}
    </Page>
  );
}

const styles = StyleSheet.create({
  idleNotice: { backgroundColor: color.amberBg, borderColor: '#F0D89A' },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  locTitleBox: { flex: 1, minWidth: 0, gap: 4 },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  locName: { ...type.heading, color: color.ink },
  loadStrip: { backgroundColor: color.bg, borderRadius: 10, paddingHorizontal: 11, paddingVertical: 8 },
  loadStripText: { ...type.caption, color: color.muted },
  loadStripStrong: { ...type.label, color: color.ink, fontVariant: ['tabular-nums'] },
  stopProgressBox: {
    backgroundColor: color.soft,
    borderRadius: 12,
    padding: 12,
    gap: 6,
  },
  progressLabel: { ...type.label, color: color.accent, flex: 1 },
  progressActual: { ...type.label, color: color.ink },
  progressHint: { ...type.caption, color: color.muted },
  pickerList: { gap: 6, paddingTop: 6, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: color.line },
  pickerTitle: { ...type.label, color: color.muted },
  pickerItem: {
    borderRadius: 11,
    borderWidth: 1,
    borderColor: color.line,
    backgroundColor: color.bg,
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 2,
  },
  pickerItemActive: { backgroundColor: color.soft, borderColor: color.accent },
  pickerItemName: { ...type.label, color: color.ink },
  pickerItemMeta: { ...type.caption, color: color.muted },
  uncertainBox: { backgroundColor: color.dangerBg, borderColor: '#E9B8BE' },
  uncertainItem: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  uncertainCopy: { flex: 1, minWidth: 0, gap: 2 },
  uncertainTitle: { ...type.label, color: color.danger },
  uncertainDesc: { ...type.caption, color: color.ink },
  feedbackBox: { borderRadius: 14, borderWidth: 1, padding: 13, gap: 3 },
  feedbackGreen: { backgroundColor: color.soft, borderColor: '#B8DAC6' },
  feedbackAmber: { backgroundColor: color.amberBg, borderColor: '#F0D89A' },
  feedbackRed: { backgroundColor: color.dangerBg, borderColor: '#E9B8BE' },
  feedbackTitle: { ...type.label },
  feedbackDetail: { ...type.caption, color: color.ink },
  confirmCard: { borderColor: '#F0D89A', backgroundColor: '#FFFDF7' },
  scanner: {
    height: 232,
    borderRadius: 22,
    overflow: 'hidden',
    backgroundColor: '#122E28',
    justifyContent: 'center',
    alignItems: 'center',
  },
  scannerFrame: {
    width: 150,
    height: 150,
    borderWidth: 2,
    borderColor: '#BDE2C9',
    borderRadius: 21,
    alignItems: 'center',
    justifyContent: 'center',
  },
  scannerBadge: {
    position: 'absolute',
    bottom: 12,
    backgroundColor: '#122E28CC',
    paddingHorizontal: 11,
    paddingVertical: 4,
    borderRadius: 10,
  },
  scannerBadgeText: { ...type.caption, color: '#DDF2E7', fontSize: 12 },
  switchRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  switchCopy: { flex: 1, minWidth: 0, gap: 2 },
  switchTitle: { ...type.label, color: color.ink },
  switchDesc: { ...type.caption, color: color.muted },
  divider: { height: StyleSheet.hairlineWidth, backgroundColor: color.line },
  quickSubtitle: { ...type.label, color: color.muted, marginTop: 2 },
  quickGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  quickChip: {
    borderRadius: 12,
    borderWidth: 1,
    borderColor: color.line,
    backgroundColor: color.bg,
    paddingHorizontal: 11,
    paddingVertical: 8,
    gap: 1,
    minWidth: 118,
  },
  quickChipFault: { backgroundColor: color.dangerBg, borderColor: '#E9B8BE' },
  quickChipTruck: { backgroundColor: color.blueBg, borderColor: '#B8D5E6' },
  quickCode: { ...type.label, color: color.ink, fontVariant: ['tabular-nums'] },
  quickTag: { ...type.caption, fontSize: 11, lineHeight: 15, color: color.muted },
  emptySmall: { ...type.caption, color: color.muted },
  logRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingVertical: 6,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: color.line,
  },
  logLeft: { flex: 1, minWidth: 0, gap: 1 },
  logBike: { ...type.label, color: color.ink },
  logMeta: { ...type.caption, color: color.muted },
});
