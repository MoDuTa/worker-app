import { useCameraPermissions } from 'expo-camera';
import { getForegroundPermissionsAsync, requestForegroundPermissionsAsync } from 'expo-location';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Linking, Platform, StyleSheet, TouchableOpacity, View } from 'react-native';
import { evaluateStation, formatActionLabel, formatActualSummary, formatRecommendedSummary } from './engine';
import { openWorkerScreen, useWorker } from './session';
import { MAX_TRUCK_CAPACITY } from './types';
import { type } from './typography';
import { Button, Card, Chip, color, Copy, Empty, Field, HomeButton, Icon, InfoRow, MenuRow, Page, Surface, TextLine } from './ui';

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

export function StationDetailScreen({ id }: { id?: string }) {
  const { state, centerStations, selectWorkLocation, skipRouteStop } = useWorker();
  const station = centerStations.find((s) => s.id === id) ?? state.stations.find((s) => s.id === id);

  if (!station) {
    return (
      <Page title="대여소를 찾을 수 없어요">
        <HomeButton />
      </Page>
    );
  }

  const evalInfo = evaluateStation(station);
  const stop = state.routePlan?.stops.find((s) => s.targetType === 'station' && s.targetId === station.id);
  const faultList = state.bikes.filter(
    (b) => b.locationType === 'station' && b.locationId === station.id && b.status === 'fault',
  );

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
          {stop ? <Chip tone="green">추천 {stop.order}번 · 예상 {stop.etaMinutes}분</Chip> : null}
        </View>
        <InfoRow label="현재 정상 재고" value={`${station.normalBikes}대`} />
        <InfoRow label="AI 적정 범위" value={`${station.forecast.min}~${station.forecast.max}대 (${station.forecast.windowLabel})`} />
        <InfoRow label="대여소 수용량" value={`${station.normalBikes + station.faultBikes} / ${station.capacity}대`} />
        <InfoRow label="고장 자전거" value={`${station.faultBikes}대`} />
        {station.forecast.stale ? (
          <TextLine kind="danger">AI 예측 갱신이 지연되어 안전 대체 기준으로 표시 중입니다.</TextLine>
        ) : null}
      </Surface>

      {stop ? (
        <Surface>
          <TextLine kind="heading">추천 작업 계획</TextLine>
          <InfoRow label="권장 작업량" value={formatRecommendedSummary(stop.recommended)} />
          <InfoRow label="현재 처리량" value={formatActualSummary(stop.actual)} />
          <InfoRow label="이동 예상" value={`약 ${stop.etaMinutes}분 (${stop.distanceKm}km)`} />
          <TextLine kind="muted">{stop.reason}</TextLine>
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

      <Button
        title="이 대여소에서 QR 작업 시작"
        icon="scan"
        onPress={() => {
          selectWorkLocation('station', station.id, 'manual');
          router.navigate('/(tabs)/qr');
        }}
      />
      <Button
        title="길 안내 열기"
        icon="map"
        secondary
        onPress={() => openDirections(station.name, station.latitude, station.longitude)}
      />
      {stop && stop.status !== 'in_progress' ? (
        <Button
          title="이 방문지 건너뛰기 (예약 해제·재계산)"
          secondary
          danger
          onPress={() => {
            skipRouteStop(station.id);
            router.back();
          }}
        />
      ) : null}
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
              detail={`${st.address} · 정상 ${st.normalBikes}대 (적정 ${st.forecast.min}~${st.forecast.max}) · ${evalInfo.label}`}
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
  const { state, markAlertRead, markAllAlertsRead, triggerDynamicEvent } = useWorker();

  return (
    <Page
      title="동선 변경 · 긴급 알림"
      subtitle="실시간 시민 대여·반납 및 고장 신고에 따른 동선 변경 내역을 확인합니다.">
      {/* Dynamic Re-optimization Event Simulator (PDF Page 6 & 10) */}
      <Surface>
        <Chip tone="blue">실시간 재최적화 체험 (수용 테스트)</Chip>
        <TextLine kind="muted">
          백엔드 이벤트 발생 시 기사 앱의 동선 갱신과 알림 동작을 바로 확인할 수 있어요.
        </TextLine>
        <View style={styles.simButtons}>
          <Button
            title="대규모 시민 반납 (배치 취소·재평가)"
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
            title="AI 적정 재고 예측 최신화"
            icon="clock"
            secondary
            compact
            onPress={() => triggerDynamicEvent('ai_forecast_update')}
          />
        </View>
      </Surface>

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
                    : alert.type === 'citizen_surge' || alert.type === 'ai_warning'
                      ? 'amber'
                      : 'green'
                }>
                {alert.type === 'urgent_fault'
                  ? '긴급 고장'
                  : alert.type === 'citizen_surge'
                    ? '대규모 반납'
                    : alert.type === 'ai_warning'
                      ? 'AI 경고'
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
        <Chip tone={log.status === 'success' ? 'green' : 'red'}>
          {log.status === 'success' ? '서버 반영 완료' : '확인 필요'}
        </Chip>
        <InfoRow label="자전거 번호" value={log.bikeId} />
        <InfoRow label="작업 위치" value={`${log.locationName} (${log.locationType === 'center' ? '센터' : '대여소'})`} />
        <InfoRow label="작업 유형" value={formatActionLabel(log.action)} />
        <InfoRow label="처리 시각" value={new Date(log.timestamp).toLocaleString('ko-KR')} />
        <InfoRow label="요청 식별자" value={log.idempotencyKey} />
        {log.note ? <InfoRow label="비고" value={log.note} /> : null}
      </Surface>
      <Button title="이력 목록으로 돌아가기" secondary onPress={() => router.back()} />
    </Page>
  );
}

export function DriverProfileScreen() {
  const { state, driver, center, logout, resetDemoData } = useWorker();
  const [cameraPermission, requestCameraPermission] = useCameraPermissions();
  const [locationGranted, setLocationGranted] = useState<boolean | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);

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
        <TextLine kind="heading">계정 및 체험 데이터</TextLine>
        <Button
          title="로그아웃"
          secondary
          onPress={() => {
            logout();
            router.dismissTo('/');
          }}
        />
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
});
