import { useCameraPermissions } from 'expo-camera';
import { getForegroundPermissionsAsync, requestForegroundPermissionsAsync } from 'expo-location';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Platform, Pressable, StyleSheet, Switch, TouchableOpacity, View } from 'react-native';
import {
  evaluateStation,
  formatActionLabel,
  formatActualSummary,
  formatRecommendedSummary,
  isActiveStopStatus,
  remainingCapacity,
} from './engine';
import { openWorkerScreen, useWorker } from './session';
import { MAX_TRUCK_CAPACITY } from './types';
import { type } from './typography';
import { Button, Card, Chip, color, Copy, Empty, Field, HomeButton, Icon, InfoRow, MenuRow, Page, Surface, TextLine } from './ui';

const QUICK_SKIP_REASONS = ['현장 혼잡', '주차 불가', '도로 통제', '안전상 접근 불가'];

export function StationDetailScreen({ id }: { id?: string }) {
  const { state, centerStations, selectWorkLocation, skipRouteStop, reportNotFound } = useWorker();
  const station = centerStations.find((s) => s.id === id) ?? state.stations.find((s) => s.id === id);

  const [showSkipForm, setShowSkipForm] = useState(false);
  const [skipReason, setSkipReason] = useState('');
  const [skipError, setSkipError] = useState('');

  const [showNotFoundForm, setShowNotFoundForm] = useState(false);
  const [notFoundBikeId, setNotFoundBikeId] = useState('');
  const [notFoundMemo, setNotFoundMemo] = useState('');
  const [notFoundFeedback, setNotFoundFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  if (!station) {
    return (
      <Page title="대여소를 찾을 수 없어요">
        <HomeButton />
      </Page>
    );
  }

  const evalInfo = evaluateStation(station);
  const stop =
    state.routePlan?.stops.find(
      (s) => s.targetType === 'station' && s.targetId === station.id && isActiveStopStatus(s.status),
    ) ??
    [...(state.routePlan?.stops ?? [])]
      .reverse()
      .find((s) => s.targetType === 'station' && s.targetId === station.id);
  const faultList = state.bikes.filter(
    (b) =>
      b.locationType === 'station' &&
      b.locationId === station.id &&
      b.status === 'fault' &&
      b.rentalStatus !== 'unrecovered',
  );
  const canSkip = !!stop && (stop.status === 'pending' || stop.status === 'arrived');
  const reportedNotFoundIds = new Set(
    stop ? state.notFoundReports.filter((r) => r.stopId === stop.id).map((r) => r.bikeId) : [],
  );
  const unrecoveredBikeIds = new Set(
    state.bikes.filter((b) => b.rentalStatus === 'unrecovered').map((b) => b.id),
  );
  const notFoundCandidates = Array.from(
    new Set([...(stop?.linkedReports ?? []).map((r) => r.bikeId), ...faultList.map((b) => b.id)]),
  ).filter(
    (bikeId) =>
      !state.load.faultBikes.includes(bikeId) &&
      !state.load.normalBikes.includes(bikeId) &&
      !reportedNotFoundIds.has(bikeId) &&
      !unrecoveredBikeIds.has(bikeId),
  );
  const canReportNotFound =
    !!state.session?.active && !!stop && isActiveStopStatus(stop.status) && notFoundCandidates.length > 0;

  function handleConfirmSkip() {
    if (!station) return;
    setSkipError('');
    const res = skipRouteStop(station.id, skipReason);
    if (!res.ok) {
      setSkipError(res.reason);
      return;
    }
    router.back();
  }

  function handleSubmitNotFound() {
    if (!stop) return;
    const candidate = notFoundCandidates.includes(notFoundBikeId)
      ? notFoundBikeId
      : (notFoundCandidates[0] ?? '');
    if (!candidate) {
      setNotFoundFeedback({ ok: false, text: '현재 방문의 고장·신고 회수 대상 자전거만 미발견 보고할 수 있어요.' });
      return;
    }
    const res = reportNotFound(stop.id, candidate, notFoundMemo);
    if (!res.ok) {
      setNotFoundFeedback({ ok: false, text: res.reason });
      return;
    }
    setNotFoundFeedback({ ok: true, text: res.message });
    setNotFoundMemo('');
    setShowNotFoundForm(false);
  }

  return (
    <Page title={station.name} subtitle={`${station.region} · ${station.address}`}>
      <Surface>
        <View style={styles.chipRow}>
          <Chip
            tone={
              evalInfo.status === 'surplus'
                ? 'amber'
                : evalInfo.status === 'shortage'
                  ? 'blue'
                  : evalInfo.status === 'stale'
                    ? 'plain'
                    : 'green'
            }>
            {evalInfo.label}
          </Chip>
          {station.faultBikes > 0 ? <Chip tone="red">고장 {station.faultBikes}대</Chip> : null}
          {stop && isActiveStopStatus(stop.status) ? (
            <Chip tone="green">추천 {stop.order}번 · 예상 {stop.etaMinutes}분</Chip>
          ) : null}
          {stop?.isImminentArrival ? <Chip tone="blue">500m 도착 임박 보호</Chip> : null}
        </View>
        <InfoRow label="현재 정상 재고" value={`${station.normalBikes}대`} />
        <InfoRow
          label="AI 적정 범위"
          value={
            station.forecast.stale
              ? '예측 미수신'
              : station.forecast.target != null
                ? `최소 ${station.forecast.min} · 적정 ${station.forecast.target} · 최대 ${station.forecast.max}대 (${station.forecast.windowLabel})`
                : `${station.forecast.min}~${station.forecast.max}대 (${station.forecast.windowLabel})`
          }
        />
        <InfoRow label="대여소 수용량" value={`${station.normalBikes + station.faultBikes} / ${station.capacity}대`} />
        <InfoRow label="고장 자전거" value={`${station.faultBikes}대`} />
        <InfoRow label="주소" value={station.address} />
        {station.forecast.stale ? (
          <TextLine kind="danger">
            AI 예측 미수신으로 별도 대체 기준 없이 자동 재배치 후보에서 제외되었습니다.
          </TextLine>
        ) : null}
      </Surface>

      {stop ? (
        <Surface>
          <TextLine kind="heading">추천 작업 계획</TextLine>
          <InfoRow label="권장 작업량" value={formatRecommendedSummary(stop.recommended)} />
          <InfoRow label="현재 처리량" value={formatActualSummary(stop.actual)} />
          <InfoRow label="이동 예상" value={`약 ${stop.etaMinutes}분 (${stop.distanceKm}km · 도로보정 반영)`} />
          <TextLine kind="muted">{stop.reason}</TextLine>
        </Surface>
      ) : null}

      {stop?.linkedReports?.length ? (
        <Surface>
          <TextLine kind="heading">연결된 신고 내역 ({stop.linkedReports.length}건)</TextLine>
          {stop.linkedReports.map((rep) => (
            <InfoRow key={rep.reportId} label={`${rep.bikeId} · ${rep.reportId}`} value={rep.summary} />
          ))}
        </Surface>
      ) : null}

      {faultList.length > 0 ? (
        <Surface>
          <TextLine kind="heading">회수 대상 고장 자전거</TextLine>
          {faultList.map((bike) => (
            <InfoRow
              key={bike.id}
              label={`${bike.id} (${bike.faultType ?? '고장 신고'})`}
              value={bike.faultSeverity === 'high' ? '우선 회수' : '일반 회수'}
            />
          ))}
        </Surface>
      ) : null}

      {notFoundFeedback ? (
        <Surface style={notFoundFeedback.ok ? styles.okBox : styles.errorBox}>
          <TextLine kind={notFoundFeedback.ok ? 'body' : 'danger'}>{notFoundFeedback.text}</TextLine>
        </Surface>
      ) : null}

      <Button
        title="이 대여소에서 QR 작업 시작"
        icon="scan"
        onPress={() => {
          selectWorkLocation('station', station.id, 'manual');
          router.navigate('/(tabs)/qr');
        }}
      />

      {canReportNotFound ? (
        <Surface>
          <Button
            title={showNotFoundForm ? '현장 미발견 보고 닫기' : '자전거별 현장 미발견 보고'}
            secondary
            danger
            compact
            onPress={() => setShowNotFoundForm((v) => !v)}
          />
          {showNotFoundForm ? (
            <View style={styles.inlineForm}>
              <TextLine kind="muted">
                회수 대상 자전거를 현장에서 찾지 못한 경우 사유(5~300자)를 남기면 즉시 장기 미회수로 반영됩니다. 같은 대여소의 다른 작업은 계속 진행할 수 있어요.
              </TextLine>
              {notFoundCandidates.length > 0 ? (
                <View style={styles.chipRow}>
                  {notFoundCandidates.map((bikeId) => {
                    const selected = (notFoundBikeId || notFoundCandidates[0]) === bikeId;
                    return (
                      <Pressable
                        key={bikeId}
                        onPress={() => setNotFoundBikeId(bikeId)}
                        style={[styles.reasonPill, selected && styles.reasonPillDanger]}>
                        <Copy style={[styles.reasonPillText, selected && { color: color.danger }]}>{bikeId}</Copy>
                      </Pressable>
                    );
                  })}
                </View>
              ) : null}
              <Field
                label="미발견 사유 (필수 · 5~300자)"
                placeholder="예: 대여소 및 주변 반경 30m 수색했으나 자전거 없음"
                value={notFoundMemo}
                maxLength={300}
                onChangeText={setNotFoundMemo}
              />
              <Button
                title="미발견 보고 제출"
                danger
                compact
                disabled={notFoundMemo.trim().length < 5 || state.isOffline}
                onPress={handleSubmitNotFound}
              />
            </View>
          ) : null}
        </Surface>
      ) : null}

      {canSkip ? (
        <Surface>
          <Button
            title={showSkipForm ? '건너뛰기 입력 닫기' : '이 방문지 건너뛰기 (사유 입력)'}
            secondary
            danger
            compact
            onPress={() => {
              setShowSkipForm((v) => !v);
              setSkipError('');
            }}
          />
          {showSkipForm ? (
            <View style={styles.inlineForm}>
              <TextLine kind="muted">
                건너뛰기 사유를 입력하면 30분간 재할당에서 제외되고 다른 기사에게 우선 재배정됩니다.
              </TextLine>
              <View style={styles.chipRow}>
                {QUICK_SKIP_REASONS.map((preset) => (
                  <Pressable
                    key={preset}
                    onPress={() => {
                      setSkipReason(preset);
                      setSkipError('');
                    }}
                    style={[styles.reasonPill, skipReason === preset && styles.reasonPillActive]}>
                    <Copy style={[styles.reasonPillText, skipReason === preset && { color: color.accent }]}>
                      {preset}
                    </Copy>
                  </Pressable>
                ))}
              </View>
              <Field
                label="건너뛰기 사유 (필수 · 최대 200자)"
                placeholder="예: 대여소 앞 공사 차량 점유로 진입 불가"
                value={skipReason}
                maxLength={200}
                onChangeText={(v) => {
                  setSkipReason(v);
                  setSkipError('');
                }}
              />
              {skipError ? <TextLine kind="danger">{skipError}</TextLine> : null}
              <Button
                title="건너뛰기 확정 및 동선 재계산"
                danger
                compact
                disabled={!skipReason.trim()}
                onPress={handleConfirmSkip}
              />
            </View>
          ) : null}
        </Surface>
      ) : null}
    </Page>
  );
}

export function CenterDetailScreen() {
  const { state, center, selectWorkLocation } = useWorker();
  const normalCount = state.load.normalBikes.length;
  const faultCount = state.load.faultBikes.length;
  const freeSlots = remainingCapacity(state.load);

  return (
    <Page title={center.name} subtitle={`${center.code} · ${center.address}`}>
      <Surface>
        <View style={styles.chipRow}>
          <Chip tone="blue">소속 센터</Chip>
          {faultCount > 0 ? <Chip tone="red">고장 하차 대상 {faultCount}대</Chip> : null}
        </View>
        <InfoRow label="센터 주소" value={center.address} />
        <InfoRow label="담당 자치구" value={center.regions.join(' · ')} />
        <InfoRow label="등록 기사 / 업무 중" value={`${center.registeredDrivers}명 / ${center.activeDrivers}명`} />
      </Surface>

      <Surface>
        <TextLine kind="heading">센터 하차 · 상차 가능 현황</TextLine>
        <InfoRow label="고장 적재 (정비 구역 하차)" value={`${faultCount}대`} />
        {faultCount > 0 ? (
          <Copy style={[styles.bikeIdList, { color: color.danger }]}>{state.load.faultBikes.join(', ')}</Copy>
        ) : null}
        <InfoRow label="정상 적재 (센터 하차 가능)" value={`${normalCount}대`} />
        {normalCount > 0 ? <Copy style={styles.bikeIdList}>{state.load.normalBikes.join(', ')}</Copy> : null}
        <InfoRow label="추가 상차 여유" value={`${freeSlots} / ${MAX_TRUCK_CAPACITY}대`} />
        <TextLine kind="muted">
          고장 자전거는 소속 센터에서만 하차할 수 있으며, 정상 자전거는 센터 상차·하차 모두 가능합니다.
        </TextLine>
      </Surface>

      <Button
        title="소속 센터에서 QR 하차·상차 시작"
        icon="scan"
        onPress={() => {
          selectWorkLocation('center', center.id, 'manual');
          router.navigate('/(tabs)/qr');
        }}
      />
    </Page>
  );
}

export function StationSearchScreen() {
  const { center, centerStations, selectWorkLocation } = useWorker();
  const [query, setQuery] = useState('');
  const trimmed = query.trim();
  const matches = centerStations.filter((st) =>
    (st.name + ' ' + st.address + ' ' + st.region).includes(trimmed),
  );

  return (
    <Page title="대여소 검색 · 수동 선택" subtitle={`${center.name} 담당 권역 (${center.regions.join('·')})`}>
      <Field
        label="대여소 이름 또는 주소"
        placeholder="예: 서울숲, 뚝섬역, 성수역"
        value={query}
        onChangeText={setQuery}
        returnKeyType="search"
      />
      <MenuRow
        variant="card"
        title={`${center.name} (소속 센터)`}
        detail={`${center.address} · 고장 하차 및 정상 상·하차`}
        icon="pin"
        onPress={() => {
          selectWorkLocation('center', center.id, 'manual');
          router.navigate('/(tabs)/qr');
        }}
      />
      {matches.length ? (
        matches.map((st) => {
          const evalInfo = evaluateStation(st);
          return (
            <MenuRow
              key={st.id}
              variant="list"
              title={st.name}
              detail={
                st.forecast.stale
                  ? `${st.address} · 정상 ${st.normalBikes}대 (예측 미수신) · ${evalInfo.label}`
                  : `${st.address} · 정상 ${st.normalBikes}대 (적정 ${st.forecast.min}~${st.forecast.max}) · ${evalInfo.label}`
              }
              value={st.faultBikes > 0 ? `고장 ${st.faultBikes}` : undefined}
              icon="pin"
              onPress={() => openWorkerScreen('station', { id: st.id })}
            />
          );
        })
      ) : (
        <Empty title="일치하는 대여소가 없어요" description="담당 권역 내 대여소 이름이나 주소를 확인해 주세요." />
      )}
    </Page>
  );
}

export function NotificationsScreen() {
  const { state, markAlertRead, markAllAlertsRead } = useWorker();

  return (
    <Page
      title="동선 변경 · 긴급 알림"
      subtitle="실시간 시민 대여·반납 및 고장 신고에 따른 동선 변경 내역을 확인합니다.">
      {state.alerts.some((a) => !a.read) ? (
        <Button title="모든 알림 읽음 처리" secondary compact onPress={markAllAlertsRead} />
      ) : null}

      {state.alerts.length ? (
        state.alerts.map((alert) => (
          <TouchableOpacity
            key={alert.id}
            activeOpacity={0.8}
            onPress={() => markAlertRead(alert.id)}
            style={[styles.alertCard, !alert.read && styles.alertCardUnread]}>
            <View style={styles.rowBetween}>
              <Chip
                tone={
                  alert.type === 'urgent_fault'
                    ? 'red'
                    : alert.type === 'citizen_surge' || alert.type === 'ai_warning' || alert.type === 'not_found'
                      ? 'amber'
                      : 'green'
                }>
                {alert.type === 'urgent_fault'
                  ? '긴급 고장'
                  : alert.type === 'citizen_surge'
                    ? '대규모 반납'
                    : alert.type === 'ai_warning'
                      ? 'AI 경고'
                      : alert.type === 'not_found'
                        ? '미발견 보고'
                        : alert.type === 'route_changed'
                          ? '동선 변경'
                          : '시스템'}
              </Chip>
              <Copy style={styles.alertTime}>
                {new Date(alert.timestamp).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' })}
                {!alert.read ? ' · 새 알림' : ''}
              </Copy>
            </View>
            <Copy style={styles.alertTitle}>{alert.title}</Copy>
            <Copy style={styles.alertBody}>{alert.body}</Copy>
          </TouchableOpacity>
        ))
      ) : (
        <Empty title="수신된 알림이 없어요" description="동선 변경이나 긴급 고장 회수 요청이 도착하면 여기에 표시됩니다." />
      )}
    </Page>
  );
}

export function WorkLogDetailScreen({ id }: { id?: string }) {
  const { state } = useWorker();
  const log = state.logs.find((item) => item.id === id);
  if (!log) {
    return (
      <Page title="작업 기록을 찾을 수 없어요">
        <HomeButton />
      </Page>
    );
  }

  return (
    <Page title={formatActionLabel(log.action)} subtitle={log.locationName}>
      <Surface>
        <Chip tone={log.status === 'confirmed' ? 'green' : log.status === 'processing' ? 'amber' : 'red'}>
          {log.status === 'confirmed'
            ? '서버 반영 확정'
            : log.status === 'processing'
              ? '처리 중 · 재조회 대기'
              : '처리 실패'}
        </Chip>
        <InfoRow label="자전거 번호" value={log.bikeId} />
        <InfoRow label="작업 위치" value={`${log.locationName} (${log.locationType === 'center' ? '센터' : '대여소'})`} />
        <InfoRow label="작업 유형" value={formatActionLabel(log.action)} />
        <InfoRow label="처리 시각" value={new Date(log.timestamp).toLocaleString('ko-KR')} />
        <InfoRow label="스캔 UUID" value={log.scanUuid} />
        {log.note ? <InfoRow label="비고" value={log.note} /> : null}
      </Surface>
      <Button title="이력 목록으로 돌아가기" secondary onPress={() => router.back()} />
    </Page>
  );
}

export function DriverProfileScreen() {
  const { state, driver, center, logout } = useWorker();
  const [cameraPermission, requestCameraPermission] = useCameraPermissions();
  const [locationGranted, setLocationGranted] = useState<boolean | null>(null);

  useEffect(() => {
    if (Platform.OS === 'web') return;
    void getForegroundPermissionsAsync()
      .then((res) => setLocationGranted(res.granted))
      .catch(() => setLocationGranted(false));
  }, []);

  return (
    <Page title="내 정보 및 설정">
      {/* Account Panel matching mobile-app account.tsx */}
      <View style={styles.accountPanel}>
        <View style={styles.accountRow}>
          <View aria-hidden style={styles.accountIcon}>
            <Icon name="user" size={23} />
          </View>
          <View style={styles.identity}>
            <TextLine kind="heading">{driver ? `${driver.name} 기사님` : '로그인 필요'}</TextLine>
            <TextLine kind="muted">
              {driver ? `${center.name} · 기사번호 ${driver.badgeCode} (${driver.loginId})` : '기사 계정으로 로그인해 주세요.'}
            </TextLine>
          </View>
        </View>
      </View>

      <Surface>
        <TextLine kind="heading">소속 센터 및 운행 기준</TextLine>
        <InfoRow label="지자체 테넌트" value={driver?.tenantId ?? center.tenantId} />
        <InfoRow
          label="계정 상태"
          value={driver?.lockStatus === 'suspending' ? '중지 처리 중 (업무 시작 제한)' : '정상'}
        />
        <InfoRow label="소속 센터" value={`${center.name} (${center.code})`} />
        <InfoRow label="담당 자치구" value={center.regions.join(' · ')} />
        <InfoRow label="센터 주소" value={center.address} />
        <InfoRow label="등록 기사 / 업무 중" value={`${center.registeredDrivers}명 / ${center.activeDrivers}명`} />
        <InfoRow label="최대 적재량" value={`${MAX_TRUCK_CAPACITY}대 고정`} />
      </Surface>

      <Surface>
        <TextLine kind="heading">현재 트럭 적재 상세</TextLine>
        <InfoRow label="정상 자전거" value={`${state.load.normalBikes.length}대`} />
        {state.load.normalBikes.length > 0 ? (
          <Copy style={styles.bikeIdList}>{state.load.normalBikes.join(', ')}</Copy>
        ) : null}
        <InfoRow label="고장 자전거" value={`${state.load.faultBikes.length}대`} />
        {state.load.faultBikes.length > 0 ? (
          <Copy style={[styles.bikeIdList, { color: color.danger }]}>{state.load.faultBikes.join(', ')}</Copy>
        ) : null}
        <TextLine kind="muted">실제 적재 상태는 업무 세션 종료나 앱 재실행 후에도 유지됩니다.</TextLine>
      </Surface>

      <Card>
        <TextLine kind="heading">권한 상태</TextLine>
        <MenuRow
          variant="list"
          title="카메라 권한 (QR 스캔)"
          value={cameraPermission?.granted ? '허용됨' : '미허용'}
          icon="scan"
          onPress={() => {
            void requestCameraPermission().catch(() => undefined);
          }}
        />
        <MenuRow
          variant="list"
          title="위치 권한 (GPS 경로)"
          value={locationGranted ? '허용됨' : Platform.OS === 'web' ? '브라우저 관리' : '미허용'}
          icon="target"
          onPress={() => {
            if (Platform.OS !== 'web') {
              void requestForegroundPermissionsAsync()
                .then((res) => setLocationGranted(res.granted))
                .catch(() => undefined);
            }
          }}
        />
      </Card>

      <Card>
        <TextLine kind="heading">계정</TextLine>
        <Button
          title="로그아웃"
          secondary
          onPress={() => {
            logout();
            router.dismissTo('/');
          }}
        />
      </Card>

      <Card>
        <MenuRow
          variant="list"
          title="개발자 테스트 도구"
          detail="백엔드 연동 전 시뮬레이션 · 체험 데이터 초기화"
          icon="bolt"
          onPress={() => openWorkerScreen('devtools')}
        />
      </Card>
    </Page>
  );
}

export function DevToolsScreen() {
  const {
    state,
    toggleSimulateUncertainQr,
    toggleOfflineMode,
    toggleTenantShutdownNotice,
    triggerDynamicEvent,
    resetDemoData,
  } = useWorker();
  const [confirmReset, setConfirmReset] = useState(false);

  return (
    <Page
      title="개발자 테스트 도구"
      subtitle="Java 백엔드 연동 전 QA·시연용 시뮬레이션 도구입니다. 본 화면에서는 숨겨져 있습니다.">
      <Surface>
        <TextLine kind="heading">네트워크 · 안내 시뮬레이션</TextLine>
        <View style={styles.switchRow}>
          <View style={styles.switchCopy}>
            <Copy style={styles.switchTitle}>네트워크 응답 불명확 시뮬레이션</Copy>
            <Copy style={styles.switchDesc}>QR 스캔 후 처리 중 선저장 및 재조회 흐름(F-FOP-11)을 검증합니다.</Copy>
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
            <Copy style={styles.switchDesc}>오프라인 시 QR 스캔 차단 및 경고 배너(S1 E1)를 검증합니다.</Copy>
          </View>
          <Switch
            accessibilityLabel="오프라인 단절 시뮬레이션"
            value={state.isOffline}
            onValueChange={toggleOfflineMode}
            trackColor={{ false: color.line, true: color.danger }}
          />
        </View>
        <View style={styles.divider} />
        <View style={styles.switchRow}>
          <View style={styles.switchCopy}>
            <Copy style={styles.switchTitle}>지자체 운영 종료 예정 안내 배너</Copy>
            <Copy style={styles.switchDesc}>종료 예정 등록 시 홈 화면 하차·입고 유도 배너(F-FOP-05)를 표시합니다.</Copy>
          </View>
          <Switch
            accessibilityLabel="지자체 운영 종료 예정 안내 배너"
            value={!!state.tenantShutdownNotice}
            onValueChange={toggleTenantShutdownNotice}
            trackColor={{ false: color.line, true: color.amber }}
          />
        </View>
      </Surface>

      <Surface>
        <TextLine kind="heading">백엔드 이벤트 시뮬레이션</TextLine>
        <View style={styles.simButtons}>
          <Button
            title="대규모 시민 반납 (목적지 취소·재배정)"
            icon="bolt"
            secondary
            compact
            onPress={() => triggerDynamicEvent('citizen_return_surge')}
          />
          <Button
            title="긴급 고장 자전거 2대 신고 접수"
            icon="help"
            secondary
            danger
            compact
            onPress={() => triggerDynamicEvent('urgent_fault_report')}
          />
          <Button
            title="AI 2시간 적정 재고 예측 최신화"
            icon="clock"
            secondary
            compact
            onPress={() => triggerDynamicEvent('ai_forecast_update')}
          />
          <Button
            title="지자체 운영 종료 적용 확정 (F-FOP-10)"
            icon="lock"
            secondary
            danger
            compact
            onPress={() => triggerDynamicEvent('tenant_shutdown')}
          />
        </View>
      </Surface>

      <Card>
        <TextLine kind="heading">체험 데이터</TextLine>
        <Button
          title={confirmReset ? '초기화 한 번 더 눌러 확인' : '체험 데이터 초기화'}
          secondary
          danger={confirmReset}
          onPress={() => {
            if (!confirmReset) {
              setConfirmReset(true);
              return;
            }
            resetDemoData();
            setConfirmReset(false);
            router.dismissTo('/');
          }}
        />
      </Card>
    </Page>
  );
}

const styles = StyleSheet.create({
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  inlineForm: { gap: 8, paddingTop: 6 },
  reasonPill: {
    borderRadius: 10,
    borderWidth: 1,
    borderColor: color.line,
    backgroundColor: color.bg,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  reasonPillActive: { backgroundColor: color.soft, borderColor: color.accent },
  reasonPillDanger: { backgroundColor: color.dangerBg, borderColor: '#E9B8BE' },
  reasonPillText: { ...type.label, fontSize: 12, color: color.ink },
  okBox: { backgroundColor: color.soft, borderColor: '#B8DAC6' },
  errorBox: { backgroundColor: color.dangerBg, borderColor: '#E9B8BE' },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  simButtons: { gap: 8, marginTop: 4 },
  alertCard: {
    backgroundColor: color.white,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: color.line,
    padding: 15,
    gap: 6,
  },
  alertCardUnread: { borderColor: color.accent, borderWidth: 1.5 },
  alertTime: { ...type.caption, color: color.muted },
  alertTitle: { ...type.action, color: color.ink },
  alertBody: { ...type.caption, color: color.muted },
  accountPanel: { padding: 16, gap: 14, backgroundColor: color.soft, borderRadius: 14 },
  accountRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  accountIcon: {
    width: 44,
    height: 44,
    flexShrink: 0,
    borderRadius: 12,
    backgroundColor: color.white,
    alignItems: 'center',
    justifyContent: 'center',
  },
  identity: { flex: 1, minWidth: 0, gap: 3 },
  bikeIdList: { ...type.caption, color: color.ink, fontVariant: ['tabular-nums'] },
  switchRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  switchCopy: { flex: 1, minWidth: 0, gap: 2 },
  switchTitle: { ...type.label, color: color.ink },
  switchDesc: { ...type.caption, color: color.muted },
  divider: { height: StyleSheet.hairlineWidth, backgroundColor: color.line },
});
