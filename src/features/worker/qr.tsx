import { CameraView, useCameraPermissions } from 'expo-camera';
import { router, useIsFocused } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Platform, Pressable, StyleSheet, Switch, TouchableOpacity, View } from 'react-native';
import {
  formatActionLabel,
  formatActualSummary,
  formatRecommendedSummary,
  getCurrentActiveStop,
  isActiveStopStatus,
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
    reportFaultFound,
    reportNotFound,
    requeryUncertainQr,
    finishCurrentStop,
    toggleSimulateUncertainQr,
    toggleOfflineMode,
  } = useWorker();

  const focused = useIsFocused();
  const [permission, requestPermission] = useCameraPermissions();
  const [cameraFailed, setCameraFailed] = useState(false);
  const [continuousMode, setContinuousMode] = useState(true);
  const [showLocationPicker, setShowLocationPicker] = useState(false);
  const [manualCode, setManualCode] = useState('');
  const [pendingConfirm, setPendingConfirm] = useState<{ bike: BikeRecord; inference: Extract<QrInferenceResult, { kind: 'confirm' }> } | null>(null);
  const [stopConflict, setStopConflict] = useState<{
    conflictStopId: string;
    conflictStopName: string;
    message: string;
  } | null>(null);
  const [cancelledStopNotice, setCancelledStopNotice] = useState<{
    message: string;
    nextStopName?: string;
    nextStopType?: LocationType;
    nextStopId?: string;
  } | null>(null);
  const [feedback, setFeedback] = useState<FeedbackBanner | null>(null);

  // Inline F-FOP-07 A2 (작업 중 고장 발견)
  const [showFaultForm, setShowFaultForm] = useState(false);
  const [faultBikeId, setFaultBikeId] = useState('');
  const [faultMemo, setFaultMemo] = useState('');

  // Inline F-FOP-08 A1 (현장 미발견 보고 — 방문 ID 단위로 선택·메모 격리)
  const [showNotFoundForm, setShowNotFoundForm] = useState(false);
  const [notFoundDraft, setNotFoundDraft] = useState<{ stopId: string; bikeId: string; memo: string }>({
    stopId: '',
    bikeId: '',
    memo: '',
  });

  const requestedCamera = useRef(false);
  const lastScanned = useRef<{ code: string; at: number }>({ code: '', at: 0 });
  const cameraActive = focused && !!permission?.granted && !cameraFailed;

  useEffect(() => {
    if (Platform.OS === 'web' || !focused || permission?.status !== 'undetermined' || requestedCamera.current) return;
    requestedCamera.current = true;
    void requestPermission().catch(() => setCameraFailed(true));
  }, [focused, permission?.status, requestPermission]);

  const fallbackStop = getCurrentActiveStop(state.routePlan);
  const activeLocType: LocationType =
    state.activeLocation?.type ??
    state.lastQrLocation?.type ??
    fallbackStop?.targetType ??
    'station';
  const activeLocId: string =
    state.activeLocation?.id ??
    state.lastQrLocation?.id ??
    fallbackStop?.targetId ??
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

  const matchingStop = useMemo(() => {
    const stops = state.routePlan?.stops ?? [];
    const activeMatch = stops.find(
      (s) => s.targetType === activeLocType && s.targetId === activeLocId && isActiveStopStatus(s.status),
    );
    if (activeMatch) return activeMatch;
    return [...stops].reverse().find((s) => s.targetType === activeLocType && s.targetId === activeLocId);
  }, [activeLocId, activeLocType, state.routePlan?.stops]);
  const nextActiveStop = getCurrentActiveStop(state.routePlan);

  const normalCount = state.load.normalBikes.length;
  const faultCount = state.load.faultBikes.length;
  const usedCount = totalLoad(state.load);
  const freeCount = remainingCapacity(state.load);

  // Quick demo QR tags relevant to the active location + loaded truck bikes + spec edge bikes
  const quickBikes = useMemo(() => {
    const atLocation = state.bikes
      .filter(
        (b) =>
          b.locationType === activeLocType &&
          b.locationId === activeLocId &&
          b.rentalStatus === 'available',
      )
      .slice(0, 6);
    const onTruck = state.bikes.filter(
      (b) => state.load.normalBikes.includes(b.id) || state.load.faultBikes.includes(b.id),
    );
    const undeployed = state.bikes
      .filter((b) => b.rentalStatus === 'undeployed' && b.locationType === 'center')
      .slice(0, 2);
    const blockedRenting = state.bikes.find((b) => b.rentalStatus === 'renting');
    return { atLocation, onTruck, undeployed, blockedRenting };
  }, [activeLocId, activeLocType, state.bikes, state.load.faultBikes, state.load.normalBikes]);

  const notFoundCandidates = useMemo(() => {
    if (!matchingStop || matchingStop.targetType !== 'station') return [];
    const fromReports = (matchingStop.linkedReports ?? []).map((r) => r.bikeId);
    const stationFaults = state.bikes
      .filter((b) => b.locationType === 'station' && b.locationId === matchingStop.targetId && b.status === 'fault')
      .map((b) => b.id);
    return Array.from(new Set([...fromReports, ...stationFaults]));
  }, [matchingStop, state.bikes]);

  const currentStopId = matchingStop?.id ?? '';
  const activeNotFoundDraft =
    notFoundDraft.stopId === currentStopId ? notFoundDraft : { stopId: currentStopId, bikeId: '', memo: '' };
  const selectedNotFoundBikeId = notFoundCandidates.includes(activeNotFoundDraft.bikeId)
    ? activeNotFoundDraft.bikeId
    : (notFoundCandidates[0] ?? '');
  const notFoundMemo = activeNotFoundDraft.memo;

  const canReportNotFound =
    !!state.session?.active &&
    !!matchingStop &&
    isActiveStopStatus(matchingStop.status) &&
    matchingStop.recommended.faultPickup > 0 &&
    matchingStop.actual.faultPickup === 0;

  const recentLogs = state.logs.slice(0, 5);

  function commitAction(bikeId: string, action: WorkAction, warning?: string) {
    const res = executeQrWork(bikeId, action);
    setPendingConfirm(null);
    setStopConflict(null);
    setCancelledStopNotice(null);

    if (res.ok) {
      setFeedback({
        tone: warning ? 'amber' : 'green',
        title: `${formatActionLabel(action)} 확정 · ${bikeId}`,
        detail: warning ?? res.message,
      });
      setManualCode('');
    } else if (res.status === 'processing') {
      setFeedback({
        tone: 'red',
        title: `처리 중 · ${bikeId} (성공 미확정)`,
        detail: res.message,
      });
    } else if (res.status === 'unfinished_stop_conflict') {
      setStopConflict({
        conflictStopId: res.conflictStopId,
        conflictStopName: res.conflictStopName,
        message: res.message,
      });
      setFeedback({
        tone: 'amber',
        title: '이전 방문지 작업 완료 확인 필요',
        detail: res.message,
      });
    } else if (res.status === 'cancelled_stop') {
      setCancelledStopNotice({
        message: res.message,
        nextStopName: res.nextStopName,
        nextStopType: res.nextStopType,
        nextStopId: res.nextStopId,
      });
      setFeedback({
        tone: 'red',
        title: '취소된 목적지 작업 차단',
        detail: res.message,
      });
    } else {
      setFeedback({
        tone: 'red',
        title: res.status === 'offline' ? '오프라인 상태' : '작업을 처리할 수 없어요',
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

    if (state.isOffline) {
      setFeedback({
        tone: 'red',
        title: '오프라인 상태에서는 QR 작업이 불가해요',
        detail: '네트워크 연결을 확인한 뒤 다시 스캔해 주세요.',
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

  function handleSubmitFaultFound() {
    const targetBike = faultBikeId.trim() || state.load.normalBikes[0] || '';
    if (!targetBike) {
      setFeedback({ tone: 'red', title: '자전거 선택 필요', detail: '고장이 발견된 적재 자전거를 선택하거나 번호를 입력해 주세요.' });
      return;
    }
    const res = reportFaultFound(targetBike, faultMemo);
    if (!res.ok) {
      setFeedback({ tone: 'red', title: '고장 발견 신고 불가', detail: res.reason });
      return;
    }
    setFeedback({ tone: 'amber', title: `작업 중 고장 발견 · ${targetBike}`, detail: res.message });
    setFaultBikeId('');
    setFaultMemo('');
    setShowFaultForm(false);
  }

  function handleConfirmChoice(bikeId: string, action: WorkAction) {
    if (!state.session?.active) {
      setPendingConfirm(null);
      setFeedback({
        tone: 'amber',
        title: '업무 세션이 종료되었어요',
        detail: '홈 탭에서 업무를 다시 시작한 뒤 QR 작업을 진행해 주세요.',
      });
      return;
    }
    if (state.isOffline) {
      setPendingConfirm(null);
      setFeedback({
        tone: 'red',
        title: '오프라인 상태에서는 처리할 수 없어요',
        detail: '네트워크 연결을 확인한 뒤 다시 스캔해 주세요.',
      });
      return;
    }

    // 확인 버튼을 누르는 시점의 최신 자전거·적재·작업 위치 기준으로 작업 가능 여부를 재검증
    const { bike, inference, error } = inspectQrBike(bikeId);
    if (error || !bike || !inference) {
      setPendingConfirm(null);
      setFeedback({
        tone: 'red',
        title: '작업 조건 재검증 실패',
        detail: error ?? '자전거 상태를 확인할 수 없어 기존 확인 작업을 취소했습니다.',
      });
      return;
    }
    if (inference.kind === 'blocked') {
      setPendingConfirm(null);
      setFeedback({
        tone: 'red',
        title: `${bike.id} 처리 불가 (상태 변경)`,
        detail: inference.reason,
      });
      return;
    }
    if (inference.kind === 'ready') {
      if (inference.action === action) {
        commitAction(bike.id, action, inference.warning);
      } else {
        setPendingConfirm(null);
        setFeedback({
          tone: 'amber',
          title: `${bike.id} 작업 조건이 변경되었어요`,
          detail: `현재 기준 권장 작업은 '${formatActionLabel(inference.action)}'입니다. 다시 스캔해 확인해 주세요.`,
        });
      }
      return;
    }
    const stillAllowed = inference.choices.some((c) => c.action === action);
    if (!stillAllowed) {
      setPendingConfirm(null);
      setFeedback({
        tone: 'amber',
        title: `${bike.id} 선택한 작업이 더 이상 유효하지 않아요`,
        detail: inference.reason,
      });
      return;
    }
    commitAction(bike.id, action);
  }

  function handleSubmitNotFound() {
    if (!matchingStop) return;
    if (!selectedNotFoundBikeId || !notFoundCandidates.includes(selectedNotFoundBikeId)) {
      setFeedback({
        tone: 'red',
        title: '자전거 선택 오류',
        detail: '현재 방문의 고장·신고 회수 대상 자전거만 미발견 보고할 수 있어요.',
      });
      return;
    }
    const res = reportNotFound(matchingStop.id, selectedNotFoundBikeId, notFoundMemo);
    if (!res.ok) {
      setFeedback({ tone: 'red', title: '미발견 보고 불가', detail: res.reason });
      return;
    }
    setFeedback({ tone: 'amber', title: `현장 미발견 보고 완료 · ${selectedNotFoundBikeId}`, detail: res.message });
    setNotFoundDraft({ stopId: currentStopId, bikeId: '', memo: '' });
    setShowNotFoundForm(false);
  }

  return (
    <Page
      title="QR 현장 작업"
      subtitle="자전거 QR을 연속 인식하면 위치와 적재 상태에 따라 작업 종류를 자동 판단합니다."
      tab>
      {state.isOffline ? (
        <Surface style={styles.uncertainBox}>
          <Chip tone="red">네트워크 오프라인 · QR 처리 제한</Chip>
          <TextLine>오프라인 상태에서는 QR 작업 처리와 상태 재조회가 불가합니다. 연결이 복구되면 다시 스캔해 주세요.</TextLine>
        </Surface>
      ) : null}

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
              <Chip
                tone={
                  matchingStop.status === 'in_progress'
                    ? 'green'
                    : matchingStop.status === 'cancelled'
                      ? 'red'
                      : 'amber'
                }>
                {matchingStop.status === 'in_progress'
                  ? '작업 시작 확정'
                  : matchingStop.status === 'cancelled'
                    ? '자동 취소됨'
                    : '도착 / 대기'}
              </Chip>
            </View>
            <Copy style={styles.progressActual}>실제 처리: {formatActualSummary(matchingStop.actual)}</Copy>
            <Copy style={styles.progressHint}>
              {matchingStop.status === 'in_progress'
                ? '권장 수량은 참고 기준이며 물리적 제약 범위 내에서 유연하게 작업할 수 있어요.'
                : matchingStop.status === 'cancelled'
                  ? (matchingStop.cancelReason ?? '재고가 적정 범위 내로 회복되어 자동 취소된 목적지입니다.')
                  : '첫 QR 스캔을 완료하면 작업 중 상태로 전환되고 방문 종료를 확정할 수 있어요.'}
            </Copy>
            {matchingStop.status === 'cancelled' && nextActiveStop ? (
              <Button
                title={`다음 목적지(${nextActiveStop.targetName})로 이동`}
                icon="pin"
                compact
                onPress={() => {
                  selectWorkLocation(nextActiveStop.targetType, nextActiveStop.targetId, 'manual');
                  setCancelledStopNotice(null);
                }}
              />
            ) : (
              <Button
                title="현재 방문 종료 및 동선 갱신"
                icon="check"
                secondary
                compact
                disabled={matchingStop.status !== 'in_progress'}
                onPress={handleFinishStop}
              />
            )}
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

      {/* Uncertain QR Requests requiring Re-Query (F-FOP-11) */}
      {state.uncertainRequests.length > 0 ? (
        <Surface style={styles.uncertainBox}>
          <Chip tone="red">처리 중 · 응답 불명확 ({state.uncertainRequests.length}건)</Chip>
          <Copy style={styles.uncertainHint}>
            15초 경과 시 30초 주기로 서버 처리 여부를 자동 확인하며, 아래 버튼으로 즉시 재조회할 수 있어요.
          </Copy>
          {state.uncertainRequests.map((req) => (
            <View key={req.id} style={styles.uncertainItem}>
              <View style={styles.uncertainCopy}>
                <Copy style={styles.uncertainTitle}>
                  {req.bikeId} · {formatActionLabel(req.action)}
                </Copy>
                <Copy style={styles.uncertainDesc}>
                  {req.locationName} · UUID {req.scanUuid.slice(0, 8)}…
                </Copy>
              </View>
              <Button
                title="상태 재조회"
                danger
                compact
                disabled={state.isOffline}
                onPress={() => {
                  const res = requeryUncertainQr(req.id);
                  setFeedback({
                    tone: res.ok ? 'green' : 'red',
                    title: res.ok ? '재조회 확정 완료' : '재조회 실패',
                    detail: res.message,
                  });
                }}
              />
            </View>
          ))}
        </Surface>
      ) : null}

      {/* Unfinished Stop Departure Guard (R-FOP-05) */}
      {stopConflict ? (
        <Surface style={styles.confirmCard}>
          <Chip tone="amber">이전 방문지 미완료 확인</Chip>
          <TextLine kind="heading">
            {stopConflict.conflictStopName} 작업이 완료되었나요? 완료되지 않았나요?
          </TextLine>
          <TextLine>{stopConflict.message}</TextLine>
          <Button
            title={`${stopConflict.conflictStopName} 방문 완료 확정`}
            icon="check"
            compact
            onPress={() => {
              const res = finishCurrentStop(stopConflict.conflictStopId, { preserveActiveLocation: true });
              if (!res.ok) {
                setFeedback({ tone: 'red', title: '방문 완료 보류', detail: res.reason });
                return;
              }
              setStopConflict(null);
              if (res.preservedLocationValid === false) {
                setFeedback({
                  tone: 'amber',
                  title: `${stopConflict.conflictStopName} 방문 완료 · 위치 재선택 필요`,
                  detail: `현재 선택된 위치(${activeLocName})는 취소되었거나 더 이상 작업 가능하지 않습니다. 상단 '위치 변경'에서 작업 위치를 다시 선택해 주세요.`,
                });
              } else {
                setFeedback({
                  tone: 'green',
                  title: `${stopConflict.conflictStopName} 방문 완료 확정`,
                  detail: `현재 선택된 위치(${activeLocName})를 유지했습니다. 이제 새 QR 작업을 계속 진행할 수 있어요.`,
                });
              }
            }}
          />
          <Button
            title={`${stopConflict.conflictStopName}로 돌아가기`}
            secondary
            compact
            onPress={() => {
              const prevStop = state.routePlan?.stops.find((s) => s.id === stopConflict.conflictStopId);
              if (prevStop) {
                selectWorkLocation(prevStop.targetType, prevStop.targetId, 'manual');
              }
              setStopConflict(null);
            }}
          />
        </Surface>
      ) : null}

      {/* Cancelled Stop Block Card (F-FOP-07 E1 / F-FOP-09) */}
      {cancelledStopNotice ? (
        <Surface style={styles.uncertainBox}>
          <Chip tone="red">자동 취소된 목적지</Chip>
          <TextLine>{cancelledStopNotice.message}</TextLine>
          {cancelledStopNotice.nextStopType && cancelledStopNotice.nextStopId ? (
            <Button
              title={`다음 목적지(${cancelledStopNotice.nextStopName ?? '추천 위치'})로 이동`}
              icon="pin"
              compact
              onPress={() => {
                selectWorkLocation(cancelledStopNotice.nextStopType!, cancelledStopNotice.nextStopId!, 'manual');
                setCancelledStopNotice(null);
              }}
            />
          ) : null}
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
              onPress={() => handleConfirmChoice(pendingConfirm.bike.id, choice.action)}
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
            <Copy style={styles.switchDesc}>UUID 기록 후 응답 미확정 시 30초 자동·수동 재조회 흐름을 검증합니다.</Copy>
          </View>
          <Switch
            accessibilityLabel="네트워크 응답 불명확 시뮬레이션"
            value={state.simulateUncertainQr}
            onValueChange={toggleSimulateUncertainQr}
            trackColor={{ false: color.line, true: color.danger }}
          />
        </View>
        <View style={styles.divider} />
        <View style={styles.switchRow}>
          <View style={styles.switchCopy}>
            <Copy style={styles.switchTitle}>오프라인 단절 시뮬레이션</Copy>
            <Copy style={styles.switchDesc}>네트워크 끊김 시 QR 스캔 차단 및 안내 배너(S1 E1)를 검증합니다.</Copy>
          </View>
          <Switch
            accessibilityLabel="오프라인 단절 시뮬레이션"
            value={state.isOffline}
            onValueChange={toggleOfflineMode}
            trackColor={{ false: color.line, true: color.danger }}
          />
        </View>
      </Surface>

      {/* Field Exception Actions: Fault Found (F-FOP-07 A2) & Not Found (F-FOP-08 A1) */}
      {state.session?.active ? (
        <Surface>
          <View style={styles.rowBetween}>
            <TextLine kind="heading">현장 예외 보고</TextLine>
            <Chip tone="plain">고장 발견 · 미발견</Chip>
          </View>
          <View style={styles.exceptionBtnRow}>
            <Button
              title={showFaultForm ? '고장 발견 닫기' : '작업 중 고장 발견'}
              secondary
              compact
              style={styles.flexBtn}
              onPress={() => {
                setShowFaultForm((v) => !v);
                setShowNotFoundForm(false);
              }}
            />
            {canReportNotFound ? (
              <Button
                title={showNotFoundForm ? '미발견 닫기' : '현장 미발견 보고'}
                danger
                compact
                style={styles.flexBtn}
                onPress={() => {
                  setShowNotFoundForm((v) => !v);
                  setShowFaultForm(false);
                }}
              />
            ) : null}
          </View>

          {showFaultForm ? (
            <View style={styles.inlineForm}>
              <Copy style={styles.formGuide}>
                트럭에 실린 정상 자전거에서 고장을 발견하면 고장 적재로 전환(정상 -1 / 고장 +1)합니다.
              </Copy>
              {state.load.normalBikes.length > 0 ? (
                <View style={styles.quickGrid}>
                  {state.load.normalBikes.map((id) => {
                    const selected = (faultBikeId || state.load.normalBikes[0]) === id;
                    return (
                      <Pressable
                        key={id}
                        onPress={() => setFaultBikeId(id)}
                        style={[styles.miniPill, selected && styles.miniPillActive]}>
                        <Copy style={[styles.miniPillText, selected && { color: color.accent }]}>{id}</Copy>
                      </Pressable>
                    );
                  })}
                </View>
              ) : (
                <Copy style={styles.emptySmall}>현재 트럭에 적재된 정상 자전거가 없습니다.</Copy>
              )}
              <Field
                label="고장 메모 (필수 · 최대 200자)"
                placeholder="예: 브레이크 레버 파손 확인"
                value={faultMemo}
                maxLength={200}
                onChangeText={setFaultMemo}
              />
              <Button
                title="고장 발견 전환 확정"
                danger
                compact
                disabled={state.load.normalBikes.length === 0 || !faultMemo.trim() || state.isOffline}
                onPress={handleSubmitFaultFound}
              />
            </View>
          ) : null}

          {showNotFoundForm && canReportNotFound ? (
            <View style={styles.inlineForm}>
              <Copy style={styles.formGuide}>
                고장·신고 회수 방문지에서 자전거를 찾지 못한 경우 회수 전 미발견 보고를 남길 수 있어요 (5~300자).
              </Copy>
              {notFoundCandidates.length > 0 ? (
                <View style={styles.quickGrid}>
                  {notFoundCandidates.map((id) => {
                    const selected = selectedNotFoundBikeId === id;
                    return (
                      <Pressable
                        key={id}
                        onPress={() =>
                          setNotFoundDraft({
                            stopId: currentStopId,
                            bikeId: id,
                            memo: notFoundMemo,
                          })
                        }
                        style={[styles.miniPill, selected && styles.miniPillDanger]}>
                        <Copy style={[styles.miniPillText, selected && { color: color.danger }]}>{id}</Copy>
                      </Pressable>
                    );
                  })}
                </View>
              ) : null}
              <Field
                label="미발견 사유 (필수 · 5~300자)"
                placeholder="예: 대여소 및 반경 30m 주변 수색했으나 자전거 미발견"
                value={notFoundMemo}
                maxLength={300}
                onChangeText={(text) =>
                  setNotFoundDraft({
                    stopId: currentStopId,
                    bikeId: selectedNotFoundBikeId,
                    memo: text,
                  })
                }
              />
              <Button
                title="현장 미발견 보고 제출"
                danger
                compact
                disabled={!selectedNotFoundBikeId || notFoundMemo.trim().length < 5 || state.isOffline}
                onPress={handleSubmitNotFound}
              />
            </View>
          ) : null}
        </Surface>
      ) : null}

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
        disabled={!manualCode.trim() || state.isOffline}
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
        <Copy style={styles.quickSubtitle}>명세 검증 시나리오 (최초 거치 · 대여 중 차단)</Copy>
        <View style={styles.quickGrid}>
          {quickBikes.undeployed.map((bike) => (
            <Pressable
              key={bike.id}
              onPress={() => processCode(bike.id)}
              style={({ pressed }) => [styles.quickChip, styles.quickChipGreen, pressed && { opacity: 0.72 }]}>
              <Copy style={[styles.quickCode, { color: color.accent }]}>{bike.id}</Copy>
              <Copy style={[styles.quickTag, { color: color.accent }]}>
                {activeLocType === 'station' ? '미배치 · 최초 거치' : '미배치 · 센터 상차'}
              </Copy>
            </Pressable>
          ))}
          {quickBikes.blockedRenting ? (
            <Pressable
              onPress={() => processCode(quickBikes.blockedRenting!.id)}
              style={({ pressed }) => [styles.quickChip, styles.quickChipFault, pressed && { opacity: 0.72 }]}>
              <Copy style={[styles.quickCode, { color: color.danger }]}>{quickBikes.blockedRenting.id}</Copy>
              <Copy style={[styles.quickTag, { color: color.danger }]}>대여 중 (스캔 차단)</Copy>
            </Pressable>
          ) : null}
        </View>
      </Surface>

      {/* Recent QR Results */}
      {recentLogs.length > 0 ? (
        <Surface>
          <TextLine kind="heading">최근 QR 처리 결과</TextLine>
          {recentLogs.map((log) => {
            const chipTone =
              log.status === 'processing'
                ? 'amber'
                : log.status === 'failed' ||
                    log.action === 'fault_pickup' ||
                    log.action === 'fault_found' ||
                    log.action === 'center_unload_fault'
                  ? 'red'
                  : 'green';
            const chipLabel =
              log.status === 'confirmed' ? '확정' : log.status === 'processing' ? '처리 중' : '실패';
            return (
              <View key={log.id} style={styles.logRow}>
                <View style={styles.logLeft}>
                  <Copy style={styles.logBike}>
                    {log.bikeId} · {formatActionLabel(log.action)}
                  </Copy>
                  <Copy style={styles.logMeta}>
                    {log.locationName} · {new Date(log.timestamp).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
                  </Copy>
                </View>
                <Chip tone={chipTone}>{chipLabel}</Chip>
              </View>
            );
          })}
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
  uncertainHint: { ...type.caption, color: color.ink },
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
  exceptionBtnRow: { flexDirection: 'row', gap: 8 },
  flexBtn: { flex: 1 },
  inlineForm: {
    gap: 8,
    paddingTop: 8,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: color.line,
  },
  formGuide: { ...type.caption, color: color.muted },
  miniPill: {
    borderRadius: 10,
    borderWidth: 1,
    borderColor: color.line,
    backgroundColor: color.bg,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  miniPillActive: { backgroundColor: color.soft, borderColor: color.accent },
  miniPillDanger: { backgroundColor: color.dangerBg, borderColor: '#E9B8BE' },
  miniPillText: { ...type.label, fontSize: 12, color: color.ink, fontVariant: ['tabular-nums'] },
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
  quickChipGreen: { backgroundColor: color.soft, borderColor: '#B8DAC6' },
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
