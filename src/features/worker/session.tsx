import AsyncStorage from '@react-native-async-storage/async-storage';
import { router } from 'expo-router';
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  createScanUuid,
  endpointForAction,
  validateFaultMemo,
  validateNotFoundMemo,
  validateSkipReason,
} from './api';
import type { MapCoordinate } from './map-camera';
import { distanceMeters } from './map-location';
import {
  buildServerRoutePlan,
  getCurrentActiveStop,
  getInProgressStop,
  incrementStopActual,
  inferQrAction,
  normalizeBikeCode,
  type QrInferenceResult,
} from './engine';
import {
  centerFor,
  centers,
  createInitialAlerts,
  createInitialBikes,
  createInitialLogs,
  createInitialStations,
  createSeedRoutePlanA,
  driverAccounts,
} from './mock-data';
import {
  IMMINENT_ARRIVAL_RADIUS_M,
  MAX_TRUCK_CAPACITY,
  UNCERTAIN_SCAN_AGE_MS,
  type ActiveWorkLocation,
  type BikeRecord,
  type Center,
  type DriverAccount,
  type DriverLoad,
  type LocationType,
  type NotFoundReport,
  type OperationalAlert,
  type RoutePlan,
  type Station,
  type UncertainQrRequest,
  type WorkAction,
  type WorkLog,
  type WorkerScreen,
  type WorkSession,
} from './types';

const STORAGE_KEY = 'moduta-worker-state-v3';

export type WorkerState = {
  driverId: string | null;
  rememberMe: boolean;
  onboardingCompleted: boolean;
  session: WorkSession | null;
  // R-FOP-03: Driver load persists even after work session ends
  load: DriverLoad;
  stations: Station[];
  bikes: BikeRecord[];
  routePlan: RoutePlan | null;
  skippedStopIds: string[];
  logs: WorkLog[];
  notFoundReports: NotFoundReport[];
  alerts: OperationalAlert[];
  gpsCoordinate: MapCoordinate | null;
  gpsUpdatedAt: number | null;
  lastQrLocation: { type: LocationType; id: string; name: string; coordinate: MapCoordinate; updatedAt: number } | null;
  activeLocation: ActiveWorkLocation | null;
  uncertainRequests: UncertainQrRequest[];
  simulateUncertainQr: boolean;
  isOffline: boolean;
};

function createInitialState(): WorkerState {
  const baseNow = Date.now();
  return {
    driverId: 'driver-01',
    rememberMe: true,
    onboardingCompleted: true,
    session: {
      id: 'sess-seed-' + baseNow,
      driverId: 'driver-01',
      centerId: 'center-a',
      startedAt: baseNow - 42 * 60_000,
      active: true,
    },
    load: { normalBikes: ['MDT-1001', 'MDT-1002'], faultBikes: [] },
    stations: createInitialStations(baseNow),
    bikes: createInitialBikes(baseNow),
    routePlan: createSeedRoutePlanA(baseNow),
    skippedStopIds: [],
    logs: createInitialLogs(baseNow),
    notFoundReports: [],
    alerts: createInitialAlerts(baseNow),
    gpsCoordinate: null,
    gpsUpdatedAt: null,
    lastQrLocation: {
      type: 'station',
      id: 'st-wangsimni',
      name: '왕십리역 광장',
      coordinate: { latitude: 37.5614, longitude: 127.0379 },
      updatedAt: baseNow - 18 * 60_000,
    },
    activeLocation: { type: 'station', id: 'st-seoul-forest', source: 'gps_candidate' },
    uncertainRequests: [],
    simulateUncertainQr: false,
    isOffline: false,
  };
}

export type QrSubmitOutcome =
  | { ok: true; status: 'confirmed'; log: WorkLog; message: string }
  | { ok: false; status: 'processing'; request: UncertainQrRequest; message: string }
  | {
      ok: false;
      status: 'unfinished_stop_conflict';
      conflictStopId: string;
      conflictStopName: string;
      message: string;
    }
  | {
      ok: false;
      status: 'cancelled_stop';
      nextStopName?: string;
      nextStopType?: LocationType;
      nextStopId?: string;
      message: string;
    }
  | { ok: false; status: 'offline' | 'blocked'; message: string };

export type DynamicEventKind =
  | 'citizen_return_surge'
  | 'urgent_fault_report'
  | 'ai_forecast_update'
  | 'tenant_shutdown';

export type WorkerContextValue = {
  state: WorkerState;
  ready: boolean;
  driver: DriverAccount | null;
  center: Center;
  centerStations: Station[];
  unreadAlertsCount: number;
  login: (loginId: string, password: string, rememberMe: boolean) => { ok: true } | { ok: false; error: string };
  completeOnboarding: () => void;
  logout: () => void;
  resetDemoData: () => void;
  startWorkSession: () => { ok: true } | { ok: false; reason: string };
  endWorkSession: () => { ok: true } | { ok: false; reason: string };
  refreshRoutePlan: (note?: string) => void;
  skipRouteStop: (targetId: string, reason: string) => { ok: true } | { ok: false; reason: string };
  requestCenterReturn: () => void;
  updateGpsLocation: (coordinate: MapCoordinate) => void;
  selectWorkLocation: (type: LocationType, id: string, source?: ActiveWorkLocation['source']) => void;
  inspectQrBike: (rawCode: string) => { bike?: BikeRecord; inference?: QrInferenceResult; error?: string };
  executeQrWork: (bikeId: string, action: WorkAction) => QrSubmitOutcome;
  reportFaultFound: (bikeId: string, memo: string) => { ok: true; message: string } | { ok: false; reason: string };
  reportNotFound: (stopId: string, bikeId: string, memo: string) => { ok: true; message: string } | { ok: false; reason: string };
  requeryUncertainQr: (requestId: string) => { ok: boolean; message: string };
  finishCurrentStop: (stopId: string) => { ok: true } | { ok: false; reason: string };
  markAlertRead: (alertId: string) => void;
  markAllAlertsRead: () => void;
  toggleSimulateUncertainQr: () => void;
  toggleOfflineMode: () => void;
  triggerDynamicEvent: (kind: DynamicEventKind) => void;
};

const Context = createContext<WorkerContextValue | null>(null);

export function openWorkerScreen(screen: WorkerScreen, params?: Record<string, string>) {
  router.push({ pathname: '/worker/[screen]', params: { screen, ...(params ?? {}) } });
}

export function WorkerProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<WorkerState>(createInitialState);
  const [ready, setReady] = useState(false);

  // Restore saved state on relaunch (F-FOP-05 session restore, R-FOP-03 load persistence)
  useEffect(() => {
    let active = true;
    async function restore() {
      try {
        const raw = await AsyncStorage.getItem(STORAGE_KEY);
        if (active && raw) {
          const parsed: Partial<WorkerState> = JSON.parse(raw);
          const keepLogin = !!parsed.driverId && parsed.rememberMe !== false;
          setState((base) => ({
            ...base,
            ...parsed,
            driverId: keepLogin ? (parsed.driverId ?? null) : null,
            onboardingCompleted: keepLogin && parsed.onboardingCompleted === true,
            load: parsed.load ?? base.load,
            notFoundReports: parsed.notFoundReports ?? [],
          }));
        }
      } catch {
        // Fresh mock state on storage read failure
      } finally {
        if (active) setReady(true);
      }
    }
    void restore();
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!ready) return;
    const toSave: WorkerState = {
      ...state,
      driverId: state.rememberMe ? state.driverId : null,
      onboardingCompleted: state.rememberMe ? state.onboardingCompleted : false,
    };
    void AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(toSave)).catch(() => undefined);
  }, [ready, state]);

  const driver = useMemo(
    () => driverAccounts.find((d) => d.id === state.driverId) ?? null,
    [state.driverId],
  );
  const center = useMemo(
    () => centerFor(driver?.centerId ?? centers[0].id),
    [driver?.centerId],
  );
  const centerStations = useMemo(
    () => state.stations.filter((s) => s.centerId === center.id),
    [center.id, state.stations],
  );
  const unreadAlertsCount = useMemo(
    () => state.alerts.filter((a) => !a.read).length,
    [state.alerts],
  );

  const resolveActiveLocation = useCallback(
    (st: WorkerState): { type: LocationType; id: string } => {
      if (st.activeLocation?.id) {
        return { type: st.activeLocation.type, id: st.activeLocation.id };
      }
      const currentStop = getCurrentActiveStop(st.routePlan);
      if (currentStop) {
        return { type: currentStop.targetType, id: currentStop.targetId };
      }
      if (st.lastQrLocation) {
        return { type: st.lastQrLocation.type, id: st.lastQrLocation.id };
      }
      return { type: 'station', id: centerStations[0]?.id ?? center.id };
    },
    [center.id, centerStations],
  );

  const applyQrConfirmed = useCallback(
    (
      prev: WorkerState,
      bikeId: string,
      action: WorkAction,
      locationType: LocationType,
      locationId: string,
      locationName: string,
      now: number,
      scanUuid: string,
      note?: string,
    ): { next: WorkerState; log: WorkLog } => {
      const drvId = prev.driverId ?? 'driver-01';
      const ctr = centerFor(driverAccounts.find((d) => d.id === drvId)?.centerId ?? centers[0].id);
      const normalSet = new Set(prev.load.normalBikes);
      const faultSet = new Set(prev.load.faultBikes);

      let nextBikes = prev.bikes;
      let nextStations = prev.stations;

      if (action === 'normal_pickup') {
        normalSet.add(bikeId);
        nextBikes = prev.bikes.map((b) =>
          b.id === bikeId
            ? { ...b, status: 'normal', rentalStatus: 'in_transit', locationType: 'truck', locationId: drvId }
            : b,
        );
        nextStations = prev.stations.map((s) =>
          s.id === locationId ? { ...s, normalBikes: Math.max(0, s.normalBikes - 1) } : s,
        );
      } else if (action === 'fault_pickup') {
        faultSet.add(bikeId);
        nextBikes = prev.bikes.map((b) =>
          b.id === bikeId
            ? {
                ...b,
                status: 'fault',
                rentalStatus: 'in_transit',
                operationStatus: 'inspection',
                faultType: b.faultType ?? '현장 고장 판정',
                locationType: 'truck',
                locationId: drvId,
              }
            : b,
        );
        nextStations = prev.stations.map((s) =>
          s.id === locationId ? { ...s, faultBikes: Math.max(0, s.faultBikes - 1) } : s,
        );
      } else if (action === 'normal_deploy') {
        normalSet.delete(bikeId);
        nextBikes = prev.bikes.map((b) =>
          b.id === bikeId
            ? { ...b, status: 'normal', rentalStatus: 'available', locationType: 'station', locationId }
            : b,
        );
        nextStations = prev.stations.map((s) =>
          s.id === locationId ? { ...s, normalBikes: Math.min(s.capacity, s.normalBikes + 1) } : s,
        );
      } else if (action === 'initial_dock') {
        // F-FOP-07 A1: 미배치 → 대기 (트럭에 실려 있던 건이면 정상 -1, 아니면 적재 변동 없음)
        normalSet.delete(bikeId);
        nextBikes = prev.bikes.map((b) =>
          b.id === bikeId
            ? { ...b, status: 'normal', rentalStatus: 'available', locationType: 'station', locationId }
            : b,
        );
        nextStations = prev.stations.map((s) =>
          s.id === locationId ? { ...s, normalBikes: Math.min(s.capacity, s.normalBikes + 1) } : s,
        );
      } else if (action === 'center_unload_fault') {
        faultSet.delete(bikeId);
        nextBikes = prev.bikes.map((b) =>
          b.id === bikeId
            ? {
                ...b,
                status: 'fault',
                rentalStatus: 'in_maintenance',
                operationStatus: 'inspection',
                locationType: 'center',
                locationId: ctr.id,
              }
            : b,
        );
      } else if (action === 'center_unload_normal') {
        normalSet.delete(bikeId);
        nextBikes = prev.bikes.map((b) =>
          b.id === bikeId
            ? { ...b, status: 'normal', rentalStatus: 'undeployed', locationType: 'center', locationId: ctr.id }
            : b,
        );
      } else if (action === 'center_load_normal') {
        normalSet.add(bikeId);
        nextBikes = prev.bikes.map((b) =>
          b.id === bikeId
            ? { ...b, status: 'normal', rentalStatus: 'in_transit', locationType: 'truck', locationId: drvId }
            : b,
        );
      } else if (action === 'fault_found') {
        // F-FOP-07 A2: 작업 중 고장 발견 -> bike 점검 지정, 트럭 운반 중이면 정상 -1 / 고장 +1
        const wasOnTruckNormal = normalSet.has(bikeId);
        if (wasOnTruckNormal) {
          normalSet.delete(bikeId);
          faultSet.add(bikeId);
        }
        nextBikes = prev.bikes.map((b) =>
          b.id === bikeId
            ? { ...b, status: 'fault', operationStatus: 'inspection', faultType: note ?? '작업 중 고장 발견' }
            : b,
        );
        if (!wasOnTruckNormal && locationType === 'station') {
          nextStations = prev.stations.map((s) =>
            s.id === locationId
              ? { ...s, normalBikes: Math.max(0, s.normalBikes - 1), faultBikes: s.faultBikes + 1 }
              : s,
          );
        }
      }

      const locCoord: MapCoordinate =
        locationType === 'center'
          ? { latitude: ctr.latitude, longitude: ctr.longitude }
          : (() => {
              const st = nextStations.find((s) => s.id === locationId);
              return st
                ? { latitude: st.latitude, longitude: st.longitude }
                : { latitude: ctr.latitude, longitude: ctr.longitude };
            })();

      // First QR API success confirms stop is in_progress (unless fault_found)
      const nextPlan =
        prev.routePlan && action !== 'fault_found'
          ? {
              ...prev.routePlan,
              stops: prev.routePlan.stops.map((stop) =>
                stop.targetType === locationType &&
                stop.targetId === locationId &&
                (stop.status === 'pending' || stop.status === 'arrived' || stop.status === 'in_progress')
                  ? incrementStopActual(stop, action)
                  : stop,
              ),
            }
          : prev.routePlan;

      // Update existing processing log with same scanUuid, or prepend new confirmed log
      const existingProcessing = prev.logs.find((l) => l.scanUuid === scanUuid);
      const log: WorkLog = existingProcessing
        ? { ...existingProcessing, status: 'confirmed', timestamp: now, note: note ?? existingProcessing.note }
        : {
            id: 'log-' + now + '-' + Math.floor(Math.random() * 1000),
            scanUuid,
            bikeId,
            action,
            driverId: drvId,
            locationType,
            locationId,
            locationName,
            timestamp: now,
            status: 'confirmed',
            note: note ?? endpointForAction(action),
          };
      const nextLogs = existingProcessing
        ? prev.logs.map((l) => (l.scanUuid === scanUuid ? log : l))
        : [log, ...prev.logs];

      const next: WorkerState = {
        ...prev,
        load: { normalBikes: Array.from(normalSet), faultBikes: Array.from(faultSet) },
        bikes: nextBikes,
        stations: nextStations,
        routePlan: nextPlan,
        logs: nextLogs,
        lastQrLocation: {
          type: locationType,
          id: locationId,
          name: locationName,
          coordinate: locCoord,
          updatedAt: now,
        },
        activeLocation: prev.activeLocation ?? { type: locationType, id: locationId, source: 'last_qr' },
      };

      return { next, log };
    },
    [],
  );

  // F-FOP-11: 미확정(처리 중) QR 스캔 15초 초과 시 30초 주기 자동 확인(데모 체감을 위해 5초마다 15초 경과 여부 검사)
  useEffect(() => {
    if (!ready || state.uncertainRequests.length === 0 || state.isOffline) return;
    const timer = setInterval(() => {
      const now = Date.now();
      setState((prev) => {
        if (prev.isOffline || prev.uncertainRequests.length === 0) return prev;
        const due = prev.uncertainRequests.filter((r) => now - r.requestedAt >= UNCERTAIN_SCAN_AGE_MS);
        if (due.length === 0) return prev;

        let working = {
          ...prev,
          uncertainRequests: prev.uncertainRequests.filter((r) => now - r.requestedAt < UNCERTAIN_SCAN_AGE_MS),
        };
        for (const req of due) {
          if (req.willResolveTo === 'failed') {
            working = {
              ...working,
              logs: working.logs.map((l) =>
                l.scanUuid === req.scanUuid ? { ...l, status: 'failed' as const, note: '자동 재확인 결과 미반영 실패' } : l,
              ),
            };
          } else {
            const { next } = applyQrConfirmed(
              working,
              req.bikeId,
              req.action,
              req.locationType,
              req.locationId,
              req.locationName,
              now,
              req.scanUuid,
              '30초 자동 확인 완료 (F-FOP-11)',
            );
            working = next;
          }
        }
        return {
          ...working,
          alerts: [
            {
              id: 'alert-auto-qr-' + now,
              type: 'system',
              title: `미확정 QR ${due.length}건 자동 확인 완료`,
              body: `${due.map((d) => d.bikeId).join(', ')} 스캔이 동일 UUID 멱등 재확인으로 확정되었습니다.`,
              timestamp: now,
              read: false,
            },
            ...working.alerts,
          ],
        };
      });
    }, 5000);
    return () => clearInterval(timer);
  }, [applyQrConfirmed, ready, state.isOffline, state.uncertainRequests.length]);

  const login = useCallback((loginId: string, password: string, rememberMe: boolean) => {
    const trimmed = loginId.trim().toLowerCase();
    const match = driverAccounts.find((d) => d.loginId === trimmed && d.password === password);
    if (!match) {
      return { ok: false as const, error: '기사 계정 또는 비밀번호가 맞지 않아요.' };
    }
    setState((prev) => {
      const switchingDriver = prev.driverId && prev.driverId !== match.id;
      const targetCenter = centerFor(match.centerId);
      const nextSession = switchingDriver
        ? {
            id: 'sess-login-' + Date.now(),
            driverId: match.id,
            centerId: targetCenter.id,
            startedAt: Date.now(),
            active: true,
          }
        : prev.session;
      const nextPlan =
        nextSession?.active
          ? (!switchingDriver && prev.routePlan) ||
            (match.id === 'driver-01'
              ? createSeedRoutePlanA()
              : buildServerRoutePlan({
                  previousPlan: null,
                  center: targetCenter,
                  driverId: match.id,
                  stations: prev.stations,
                  bikes: prev.bikes,
                  load: switchingDriver ? { normalBikes: [], faultBikes: [] } : prev.load,
                  origin: prev.gpsCoordinate ?? targetCenter,
                  skippedIds: [],
                }))
          : null;
      const firstActive = getCurrentActiveStop(nextPlan);
      return {
        ...prev,
        driverId: match.id,
        rememberMe,
        session: nextSession,
        load: switchingDriver ? { normalBikes: [], faultBikes: [] } : prev.load,
        routePlan: nextPlan,
        activeLocation: firstActive
          ? { type: firstActive.targetType, id: firstActive.targetId, source: 'manual' }
          : prev.activeLocation ?? {
              type: 'station',
              id: prev.stations.find((s) => s.centerId === targetCenter.id)?.id ?? '',
              source: 'manual',
            },
      };
    });
    return { ok: true as const };
  }, []);

  const completeOnboarding = useCallback(() => {
    setState((prev) => ({ ...prev, onboardingCompleted: true }));
  }, []);

  const logout = useCallback(() => {
    setState((prev) => ({
      ...prev,
      driverId: null,
      onboardingCompleted: false,
      rememberMe: false,
    }));
  }, []);

  const resetDemoData = useCallback(() => {
    const fresh = createInitialState();
    setState((prev) => ({
      ...fresh,
      driverId: prev.driverId,
      rememberMe: prev.rememberMe,
      onboardingCompleted: prev.onboardingCompleted,
    }));
  }, []);

  // F-FOP-05: 업무 시작 시 소속 센터 배정 여부 · 계정 잠금 상태(정상) · 기존 활성 세션 부재 검증
  const startWorkSession = useCallback(() => {
    if (!driver) return { ok: false as const, reason: '먼저 기사 계정으로 로그인해 주세요.' };
    if (!driver.centerId) {
      return { ok: false as const, reason: '소속 센터가 배정되지 않아 업무를 시작할 수 없습니다. 관리자에게 문의해 주세요.' };
    }
    if (driver.lockStatus === 'suspending') {
      return { ok: false as const, reason: '계정이 중지 처리 중 잠금 상태여서 새 업무를 시작할 수 없습니다.' };
    }
    if (state.session?.active) {
      return { ok: false as const, reason: '이미 활성 업무 세션이 진행 중입니다.' };
    }

    setState((prev) => {
      const ctr = centerFor(driver.centerId);
      const now = Date.now();
      const plan = buildServerRoutePlan({
        previousPlan: prev.routePlan,
        center: ctr,
        driverId: driver.id,
        stations: prev.stations,
        bikes: prev.bikes,
        load: prev.load,
        origin: prev.gpsCoordinate ?? prev.lastQrLocation?.coordinate ?? ctr,
        skippedIds: [],
        now,
      });
      const firstStop = getCurrentActiveStop(plan);
      return {
        ...prev,
        session: {
          id: 'sess-' + now,
          driverId: driver.id,
          centerId: ctr.id,
          startedAt: now,
          active: true,
        },
        skippedStopIds: [],
        routePlan: plan,
        activeLocation: firstStop
          ? { type: firstStop.targetType, id: firstStop.targetId, source: 'manual' }
          : prev.activeLocation,
        alerts: [
          {
            id: 'alert-start-' + now,
            type: 'route_changed',
            title: `업무 시작 · 추천 노선 v${plan.version} 배정`,
            body: firstStop
              ? `첫 번째 방문지는 ${firstStop.targetName}입니다.`
              : '현재 담당 권역 내 재배치 대기 작업이 없습니다.',
            timestamp: now,
            read: false,
            planVersion: plan.version,
          },
          ...prev.alerts,
        ],
      };
    });
    return { ok: true as const };
  }, [driver, state.session?.active]);

  // F-FOP-05 A1 & NF-FOP-02: 미확정 QR 0건 확인 → 비활성 종료, 예정 작업 취소, GPS 수집 중단, 적재량 유지
  const endWorkSession = useCallback(() => {
    if (state.uncertainRequests.length > 0) {
      return {
        ok: false as const,
        reason: '응답 확인 중인 미확정 QR 스캔이 있습니다. 스캔 확정 완료 후 다시 시도해 주세요.',
      };
    }
    setState((prev) => {
      if (!prev.session?.active) return prev;
      const now = Date.now();
      return {
        ...prev,
        session: { ...prev.session, active: false, endedAt: now },
        routePlan: null,
        skippedStopIds: [],
        gpsCoordinate: null,
        gpsUpdatedAt: null,
        alerts: [
          {
            id: 'alert-end-' + now,
            type: 'system',
            title: '업무 세션이 종료되었습니다',
            body: `미완료 예정 작업이 해제되고 GPS 위치 수집이 중단되었습니다. 현재 적재 상태(정상 ${prev.load.normalBikes.length}대 · 고장 ${prev.load.faultBikes.length}대)와 QR 이력은 유지됩니다.`,
            timestamp: now,
            read: false,
          },
          ...prev.alerts,
        ],
      };
    });
    return { ok: true as const };
  }, [state.uncertainRequests.length]);

  const refreshRoutePlan = useCallback((note?: string) => {
    setState((prev) => {
      if (!prev.driverId || !prev.session?.active) return prev;
      const acc = driverAccounts.find((d) => d.id === prev.driverId);
      if (!acc) return prev;
      const ctr = centerFor(acc.centerId);
      const plan = buildServerRoutePlan({
        previousPlan: prev.routePlan,
        center: ctr,
        driverId: acc.id,
        stations: prev.stations,
        bikes: prev.bikes,
        load: prev.load,
        origin: prev.gpsCoordinate ?? prev.lastQrLocation?.coordinate ?? ctr,
        skippedIds: prev.skippedStopIds,
        note,
      });
      return { ...prev, routePlan: plan };
    });
  }, []);

  // F-FOP-06: 방문지 건너뛰기 — 사유 필수(최대 200자), 본인 배정 예정 작업 상태만 허용
  const skipRouteStop = useCallback(
    (targetId: string, reason: string) => {
      if (!state.session?.active || !state.routePlan) {
        return { ok: false as const, reason: '업무 중 활성 세션에서만 방문지를 건너뛸 수 있습니다.' };
      }
      const validation = validateSkipReason(reason);
      if (!validation.ok) {
        return { ok: false as const, reason: validation.error };
      }
      const targetStop = state.routePlan.stops.find(
        (s) => s.targetId === targetId && (s.status === 'pending' || s.status === 'arrived'),
      );
      if (!targetStop) {
        return {
          ok: false as const,
          reason: '이미 작업 중이거나 완료·취소된 방문지는 건너뛸 수 없습니다. 최신 노선을 확인해 주세요.',
        };
      }

      setState((prev) => {
        if (!prev.driverId || !prev.session?.active || !prev.routePlan) return prev;
        const acc = driverAccounts.find((d) => d.id === prev.driverId);
        if (!acc) return prev;
        const ctr = centerFor(acc.centerId);
        const skipped = prev.skippedStopIds.includes(targetId)
          ? prev.skippedStopIds
          : [...prev.skippedStopIds, targetId];
        const now = Date.now();
        const planMarked: RoutePlan = {
          ...prev.routePlan,
          stops: prev.routePlan.stops.map((s) =>
            s.id === targetStop.id ? { ...s, status: 'skipped' as const, skipReason: validation.value } : s,
          ),
        };
        const plan = buildServerRoutePlan({
          previousPlan: planMarked,
          center: ctr,
          driverId: acc.id,
          stations: prev.stations,
          bikes: prev.bikes,
          load: prev.load,
          origin: prev.gpsCoordinate ?? prev.lastQrLocation?.coordinate ?? ctr,
          skippedIds: skipped,
          note: `${targetStop.targetName} 건너뛰기(${validation.value}) 반영 · 다음 노선 재계산`,
          now,
        });
        const nextFirst = getCurrentActiveStop(plan);
        return {
          ...prev,
          skippedStopIds: skipped,
          routePlan: plan,
          activeLocation:
            prev.activeLocation?.id === targetId && nextFirst
              ? { type: nextFirst.targetType, id: nextFirst.targetId, source: 'manual' }
              : prev.activeLocation,
          alerts: [
            {
              id: 'alert-skip-' + now,
              type: 'route_changed',
              title: `${targetStop.targetName} 방문을 건너뛰고 노선을 재계산했어요`,
              body: `사유: ${validation.value}${nextFirst ? ` · 다음 방문지: ${nextFirst.targetName} (v${plan.version})` : ''}`,
              timestamp: now,
              read: false,
              planVersion: plan.version,
            },
            ...prev.alerts,
          ],
        };
      });
      return { ok: true as const };
    },
    [state.routePlan, state.session?.active],
  );

  const requestCenterReturn = useCallback(() => {
    setState((prev) => {
      if (!prev.driverId) return prev;
      const acc = driverAccounts.find((d) => d.id === prev.driverId);
      if (!acc) return prev;
      const ctr = centerFor(acc.centerId);
      const now = Date.now();
      if (!prev.session?.active) {
        return {
          ...prev,
          activeLocation: { type: 'center', id: ctr.id, source: 'manual' },
        };
      }
      const plan = buildServerRoutePlan({
        previousPlan: prev.routePlan,
        center: ctr,
        driverId: acc.id,
        stations: prev.stations,
        bikes: prev.bikes,
        load: prev.load,
        origin: prev.gpsCoordinate ?? prev.lastQrLocation?.coordinate ?? ctr,
        skippedIds: prev.skippedStopIds,
        includeCenterReturn: true,
        note: `${ctr.name} 복귀 일정이 노선에 포함되었습니다.`,
        now,
      });
      return {
        ...prev,
        routePlan: plan,
        activeLocation: { type: 'center', id: ctr.id, source: 'manual' },
      };
    });
  }, []);

  // NF-FOP-02: 업무 중 활성 세션 동안만 GPS 위치 수집
  const updateGpsLocation = useCallback((coordinate: MapCoordinate) => {
    setState((prev) => {
      if (!prev.session?.active) return prev;
      const now = Date.now();
      const acc = driverAccounts.find((d) => d.id === prev.driverId);
      const ctr = centerFor(acc?.centerId ?? centers[0].id);
      const candidates: { type: LocationType; id: string; dist: number }[] = [
        { type: 'center' as const, id: ctr.id, dist: distanceMeters(coordinate, ctr) },
        ...prev.stations
          .filter((s) => s.centerId === ctr.id)
          .map((s) => ({ type: 'station' as const, id: s.id, dist: distanceMeters(coordinate, s) })),
      ].sort((a, b) => a.dist - b.dist);

      const nearest = candidates[0];
      const arrivalCandidate = nearest && nearest.dist <= 150 ? nearest : null;

      // R-FOP-04: 반경 500m 이내 1순위 방문지 도착 임박 보호 플래그 업데이트
      const firstActive = getCurrentActiveStop(prev.routePlan);
      const nextPlan = prev.routePlan
        ? {
            ...prev.routePlan,
            stops: prev.routePlan.stops.map((stop) => {
              let updated = stop;
              if (arrivalCandidate && stop.targetId === arrivalCandidate.id && stop.status === 'pending') {
                updated = { ...updated, status: 'arrived' as const };
              }
              if (firstActive && stop.id === firstActive.id && stop.targetType === 'station') {
                const st = prev.stations.find((s) => s.id === stop.targetId);
                if (st) {
                  updated = {
                    ...updated,
                    isImminentArrival: distanceMeters(coordinate, st) <= IMMINENT_ARRIVAL_RADIUS_M,
                  };
                }
              }
              return updated;
            }),
          }
        : null;

      return {
        ...prev,
        gpsCoordinate: coordinate,
        gpsUpdatedAt: now,
        routePlan: nextPlan,
        activeLocation: arrivalCandidate
          ? { type: arrivalCandidate.type, id: arrivalCandidate.id, source: 'gps_candidate' }
          : prev.activeLocation,
      };
    });
  }, []);

  const selectWorkLocation = useCallback(
    (type: LocationType, id: string, source: ActiveWorkLocation['source'] = 'manual') => {
      setState((prev) => ({
        ...prev,
        activeLocation: { type, id, source },
      }));
    },
    [],
  );

  const inspectQrBike = useCallback(
    (rawCode: string): { bike?: BikeRecord; inference?: QrInferenceResult; error?: string } => {
      const code = normalizeBikeCode(rawCode);
      if (!code) return { error: '자전거 QR 번호를 입력해 주세요.' };
      const bike = state.bikes.find((b) => b.id === code);
      if (!bike) {
        return { error: `등록되지 않은 자전거(${code})입니다. 현장 QR 번호를 확인해 주세요.` };
      }

      const loc = resolveActiveLocation(state);
      const station = loc.type === 'station' ? state.stations.find((s) => s.id === loc.id) : undefined;
      const inference = inferQrAction({
        bike,
        locationType: loc.type,
        locationId: loc.id,
        load: state.load,
        station,
        center,
      });
      return { bike, inference };
    },
    [center, resolveActiveLocation, state],
  );

  // S1, F-FOP-07, F-FOP-08: 공통 검증 + 오프라인 차단 + 미완료 이탈 차단 + 취소 대여소 차단 + UUID 멱등 처리
  const executeQrWork = useCallback(
    (bikeId: string, action: WorkAction): QrSubmitOutcome => {
      if (state.isOffline) {
        return {
          ok: false,
          status: 'offline',
          message: '통신이 단절된 오프라인 상태에서는 신규 QR 스캔을 전송할 수 없습니다. 온라인 연결 후 스캔해 주세요.',
        };
      }
      if (!state.driverId) {
        return { ok: false, status: 'blocked', message: '먼저 기사 계정으로 로그인해 주세요.' };
      }
      if (!state.session?.active) {
        return { ok: false, status: 'blocked', message: '홈 화면에서 업무를 시작한 뒤 QR 작업을 진행할 수 있어요.' };
      }

      const loc = resolveActiveLocation(state);
      const station = loc.type === 'station' ? state.stations.find((s) => s.id === loc.id) : undefined;
      const locationName = loc.type === 'center' ? center.name : (station?.name ?? '알 수 없는 대여소');

      // R-FOP-05 / S1 E2: 다른 대여소에 방문 완료하지 않은(작업 중) 방문이 있으면 B 대여소 스캔 차단
      const inProgressStop = getInProgressStop(state.routePlan);
      if (inProgressStop && (inProgressStop.targetType !== loc.type || inProgressStop.targetId !== loc.id)) {
        return {
          ok: false,
          status: 'unfinished_stop_conflict',
          conflictStopId: inProgressStop.id,
          conflictStopName: inProgressStop.targetName,
          message: `"${inProgressStop.targetName}" 작업이 완료되었나요? 완료되지 않았나요? 이전 방문을 먼저 완료 확정해야 ${locationName} QR 스캔을 진행할 수 있습니다.`,
        };
      }

      // F-FOP-07 E1 / R-FOP-04: 첫 QR 전 5분 재계산으로 취소된 예정 작업 대여소에서 스캔 시도 시 차단
      const cancelledMatch = state.routePlan?.stops.find(
        (s) => s.targetType === loc.type && s.targetId === loc.id && s.status === 'cancelled',
      );
      const hasActiveMatch = state.routePlan?.stops.some(
        (s) =>
          s.targetType === loc.type &&
          s.targetId === loc.id &&
          (s.status === 'pending' || s.status === 'arrived' || s.status === 'in_progress'),
      );
      if (cancelledMatch && !hasActiveMatch) {
        const nextStop = getCurrentActiveStop(state.routePlan);
        return {
          ok: false,
          status: 'cancelled_stop',
          nextStopName: nextStop?.targetName,
          nextStopType: nextStop?.targetType,
          nextStopId: nextStop?.targetId,
          message: `${locationName} 예정 작업은 실시간 재고 변동으로 자동 취소되었습니다.${nextStop ? ` 다음 목적지(${nextStop.targetName})로 이동해 주세요.` : ''}`,
        };
      }

      // Physical constraints check
      const currentTotal = state.load.normalBikes.length + state.load.faultBikes.length;
      if (
        (action === 'normal_pickup' || action === 'fault_pickup' || action === 'center_load_normal') &&
        currentTotal >= MAX_TRUCK_CAPACITY
      ) {
        return {
          ok: false,
          status: 'blocked',
          message: `최대 적재량(${MAX_TRUCK_CAPACITY}대)을 초과할 수 없습니다.`,
        };
      }
      if (action === 'normal_deploy' && !state.load.normalBikes.includes(bikeId)) {
        return { ok: false, status: 'blocked', message: '트럭에 적재된 정상 자전거만 배치할 수 있습니다.' };
      }
      if (action === 'center_unload_fault' && loc.type !== 'center') {
        return { ok: false, status: 'blocked', message: '고장 자전거는 소속 센터에서만 하차할 수 있습니다.' };
      }

      const now = Date.now();
      const recentDuplicate = state.logs.find(
        (l) => l.bikeId === bikeId && l.action === action && l.status === 'confirmed' && now - l.timestamp < 8000,
      );
      if (recentDuplicate) {
        return { ok: false, status: 'blocked', message: `자전거 ${bikeId}는 방금 동일 작업으로 처리되었습니다.` };
      }

      const scanUuid = createScanUuid();

      // S1 E3 & F-FOP-11: 응답 불명확 시 성공 표시 금지, '처리 중' 선저장 + 동일 UUID 재확인(30초 주기 자동 확인)
      if (state.simulateUncertainQr) {
        const req: UncertainQrRequest = {
          id: 'unc-' + now,
          scanUuid,
          bikeId,
          action,
          locationType: loc.type,
          locationId: loc.id,
          locationName,
          requestedAt: now,
          willResolveTo: 'confirmed',
          message:
            '응답을 확인하지 못해 처리 중으로 유지됩니다. 성공으로 가정하지 말고 상태 재조회를 누르거나 30초 자동 확인을 기다려 주세요.',
        };
        const processingLog: WorkLog = {
          id: 'log-proc-' + now,
          scanUuid,
          bikeId,
          action,
          driverId: state.driverId,
          locationType: loc.type,
          locationId: loc.id,
          locationName,
          timestamp: now,
          status: 'processing',
          note: '응답 대기 중 (동일 UUID 멱등 재확인 대상)',
        };
        setState((prev) => ({
          ...prev,
          uncertainRequests: [req, ...prev.uncertainRequests],
          logs: [processingLog, ...prev.logs],
        }));
        return {
          ok: false,
          status: 'processing',
          request: req,
          message: req.message,
        };
      }

      let createdLog: WorkLog | null = null;
      setState((prev) => {
        const result = applyQrConfirmed(prev, bikeId, action, loc.type, loc.id, locationName, now, scanUuid);
        createdLog = result.log;
        return result.next;
      });

      return {
        ok: true,
        status: 'confirmed',
        log: createdLog ?? {
          id: 'log-' + now,
          scanUuid,
          bikeId,
          action,
          driverId: state.driverId,
          locationType: loc.type,
          locationId: loc.id,
          locationName,
          timestamp: now,
          status: 'confirmed',
        },
        message: `${bikeId} 확정 완료 · 재고와 적재량이 갱신되었어요.`,
      };
    },
    [applyQrConfirmed, center.name, resolveActiveLocation, state],
  );

  // F-FOP-07 A2: 작업 중 고장 발견 (최대 200자, bike 점검 지정, 트럭 운반 중이면 정상 -1 / 고장 +1)
  const reportFaultFound = useCallback(
    (bikeId: string, memo: string) => {
      if (state.isOffline) {
        return { ok: false as const, reason: '오프라인 상태에서는 고장 발견을 전송할 수 없습니다.' };
      }
      if (!state.session?.active) {
        return { ok: false as const, reason: '업무 중 활성 세션에서만 고장 발견을 기록할 수 있습니다.' };
      }
      const validation = validateFaultMemo(memo);
      if (!validation.ok) return { ok: false as const, reason: validation.error };

      const code = normalizeBikeCode(bikeId);
      const bike = state.bikes.find((b) => b.id === code);
      if (!bike) return { ok: false as const, reason: `자전거 ${code}를 찾을 수 없습니다.` };

      const loc = resolveActiveLocation(state);
      const locationName =
        loc.type === 'center'
          ? center.name
          : (state.stations.find((s) => s.id === loc.id)?.name ?? center.name);
      const now = Date.now();
      const scanUuid = createScanUuid();
      const wasOnTruck = state.load.normalBikes.includes(code);

      setState((prev) => {
        const { next } = applyQrConfirmed(
          prev,
          code,
          'fault_found',
          loc.type,
          loc.id,
          locationName,
          now,
          scanUuid,
          validation.value,
        );
        return next;
      });

      return {
        ok: true as const,
        message: wasOnTruck
          ? `${code} 고장 발견 처리 완료 · bike 점검 지정 및 트럭 적재가 정상 → 고장으로 전환되었습니다.`
          : `${code} 고장 발견 처리 완료 · bike 운영 상태가 점검으로 지정되었습니다.`,
      };
    },
    [applyQrConfirmed, center.name, resolveActiveLocation, state],
  );

  // F-FOP-08 A1: 현장 미발견 보고 (회수 스캔 전 & 미확정 0건, 메모 5~300자 → 예정 작업 취소 + EV-FOP-03 + 재최적화)
  const reportNotFound = useCallback(
    (stopId: string, bikeId: string, memo: string) => {
      if (state.isOffline) {
        return { ok: false as const, reason: '오프라인 상태에서는 미발견 보고를 전송할 수 없습니다.' };
      }
      if (!state.session?.active || !state.routePlan || !state.driverId) {
        return { ok: false as const, reason: '업무 중 활성 세션에서만 미발견 보고를 올릴 수 있습니다.' };
      }
      if (state.uncertainRequests.length > 0) {
        return {
          ok: false as const,
          reason: '미확정(처리 중) QR 스캔이 남아 있어 미발견 보고를 보류합니다. 스캔 확인 후 다시 시도해 주세요.',
        };
      }
      const validation = validateNotFoundMemo(memo);
      if (!validation.ok) return { ok: false as const, reason: validation.error };

      const stop = state.routePlan.stops.find((s) => s.id === stopId);
      if (!stop || stop.targetType !== 'station') {
        return { ok: false as const, reason: '미발견 보고 대상 대여소 방문을 찾을 수 없습니다.' };
      }
      if (stop.actual.faultPickup > 0) {
        return {
          ok: false as const,
          reason: '이미 회수 스캔이 완료된 방문에서는 미발견 보고를 올릴 수 없습니다.',
        };
      }

      const now = Date.now();
      const linked = stop.linkedReports?.find((r) => r.bikeId === bikeId);
      const nfReport: NotFoundReport = {
        id: 'nf-' + now,
        stopId: stop.id,
        stationId: stop.targetId,
        stationName: stop.targetName,
        bikeId,
        reportId: linked?.reportId,
        driverId: state.driverId,
        memo: validation.value,
        reportedAt: now,
        status: 'reported',
      };

      setState((prev) => {
        if (!prev.routePlan || !prev.driverId) return prev;
        const acc = driverAccounts.find((d) => d.id === prev.driverId);
        if (!acc) return prev;
        const ctr = centerFor(acc.centerId);
        const nextSkipped = prev.skippedStopIds.includes(stop.targetId)
          ? prev.skippedStopIds
          : [...prev.skippedStopIds, stop.targetId];
        const planCancelled: RoutePlan = {
          ...prev.routePlan,
          stops: prev.routePlan.stops.map((s) =>
            s.id === stop.id
              ? { ...s, status: 'cancelled' as const, cancelReason: `현장 미발견 보고 (${bikeId})` }
              : s,
          ),
        };
        const nextPlan = buildServerRoutePlan({
          previousPlan: planCancelled,
          center: ctr,
          driverId: acc.id,
          stations: prev.stations,
          bikes: prev.bikes,
          load: prev.load,
          origin: prev.gpsCoordinate ?? prev.lastQrLocation?.coordinate ?? ctr,
          skippedIds: nextSkipped,
          note: `${stop.targetName} 현장 미발견 보고 반영 · 다음 노선 재계산`,
          now,
        });
        const nextActive = getCurrentActiveStop(nextPlan);
        return {
          ...prev,
          skippedStopIds: nextSkipped,
          routePlan: nextPlan,
          notFoundReports: [nfReport, ...prev.notFoundReports],
          activeLocation: nextActive
            ? { type: nextActive.targetType, id: nextActive.targetId, source: 'manual' }
            : prev.activeLocation,
          alerts: [
            {
              id: 'alert-nf-' + now,
              type: 'not_found',
              title: `${stop.targetName} 현장 미발견 보고 완료 (${bikeId})`,
              body: `지자체 관리자에게 미발견 알림(EV-FOP-03)을 전송하고 예정 작업을 취소했습니다. 사유: ${validation.value}`,
              timestamp: now,
              read: false,
              planVersion: nextPlan.version,
            },
            ...prev.alerts,
          ],
        };
      });

      return {
        ok: true as const,
        message: `${bikeId} 현장 미발견 보고가 접수되었습니다. 관리자가 장기 미회수 여부를 최종 확정합니다.`,
      };
    },
    [state.driverId, state.isOffline, state.routePlan, state.session?.active, state.uncertainRequests.length],
  );

  const requeryUncertainQr = useCallback(
    (requestId: string) => {
      if (state.isOffline) {
        return { ok: false, message: '오프라인 상태에서는 재조회할 수 없습니다. 온라인 연결 후 다시 시도해 주세요.' };
      }
      const target = state.uncertainRequests.find((r) => r.id === requestId);
      if (!target) return { ok: false, message: '재조회할 요청을 찾을 수 없습니다.' };
      const now = Date.now();
      setState((prev) => {
        const remaining = prev.uncertainRequests.filter((r) => r.id !== requestId);
        if (target.willResolveTo === 'failed') {
          return {
            ...prev,
            uncertainRequests: remaining,
            logs: prev.logs.map((l) =>
              l.scanUuid === target.scanUuid ? { ...l, status: 'failed' as const, note: '재조회 결과 미반영 실패' } : l,
            ),
          };
        }
        const { next } = applyQrConfirmed(
          { ...prev, uncertainRequests: remaining },
          target.bikeId,
          target.action,
          target.locationType,
          target.locationId,
          target.locationName,
          now,
          target.scanUuid,
          '동일 UUID 즉시 재조회 확정',
        );
        return next;
      });
      return {
        ok: true,
        message: `${target.bikeId} 동일 UUID 재조회로 서버 반영 확정을 확인했습니다.`,
      };
    },
    [applyQrConfirmed, state.isOffline, state.uncertainRequests],
  );

  // F-FOP-07 & F-FOP-08: 방문 완료 (작업 중 상태 + 미확정 스캔 0건 확인 → 완료 전환 및 재최적화)
  const finishCurrentStop = useCallback(
    (stopId: string) => {
      if (state.uncertainRequests.length > 0) {
        return {
          ok: false as const,
          reason: '미확정(처리 중) QR 스캔이 남아 있어 방문 완료를 보류합니다. 스캔 확정 후 다시 시도해 주세요.',
        };
      }
      const target = state.routePlan?.stops.find((s) => s.id === stopId);
      if (!target) {
        return { ok: false as const, reason: '완료할 방문지를 찾을 수 없습니다.' };
      }
      if (target.status !== 'in_progress') {
        return {
          ok: false as const,
          reason: '최소 1건 이상 QR 스캔을 완료해 작업 중 상태가 된 뒤 방문 완료할 수 있어요. 작업을 하지 않는 경우 건너뛰기 또는 미발견 보고를 이용해 주세요.',
        };
      }

      setState((prev) => {
        if (!prev.driverId || !prev.session?.active || !prev.routePlan) return prev;
        const stop = prev.routePlan.stops.find((s) => s.id === stopId);
        if (!stop) return prev;
        const acc = driverAccounts.find((d) => d.id === prev.driverId);
        if (!acc) return prev;
        const ctr = centerFor(acc.centerId);
        const now = Date.now();
        const nextSkipped = [...prev.skippedStopIds, stop.targetId];
        const planWithCompleted: RoutePlan = {
          ...prev.routePlan,
          stops: prev.routePlan.stops.map((s) =>
            s.id === stopId ? { ...s, status: 'completed' as const } : s,
          ),
        };
        const nextPlan = buildServerRoutePlan({
          previousPlan: planWithCompleted,
          center: ctr,
          driverId: acc.id,
          stations: prev.stations,
          bikes: prev.bikes,
          load: prev.load,
          origin: prev.gpsCoordinate ?? prev.lastQrLocation?.coordinate ?? ctr,
          skippedIds: nextSkipped,
          note: `${stop.targetName} 방문 완료 · 다음 추천 노선 갱신`,
          now,
        });
        const nextFirst = getCurrentActiveStop(nextPlan);
        return {
          ...prev,
          skippedStopIds: nextSkipped,
          routePlan: nextPlan,
          activeLocation: nextFirst
            ? { type: nextFirst.targetType, id: nextFirst.targetId, source: 'manual' }
            : prev.activeLocation,
          alerts: [
            {
              id: 'alert-finish-' + now,
              type: 'route_changed',
              title: `${stop.targetName} 방문을 완료했어요`,
              body: nextFirst
                ? `다음 추천 방문지: ${nextFirst.targetName} (노선 v${nextPlan.version})`
                : '남은 예정 방문지가 없습니다.',
              timestamp: now,
              read: false,
              planVersion: nextPlan.version,
            },
            ...prev.alerts,
          ],
        };
      });
      return { ok: true as const };
    },
    [state.routePlan?.stops, state.uncertainRequests.length],
  );

  const markAlertRead = useCallback((alertId: string) => {
    setState((prev) => ({
      ...prev,
      alerts: prev.alerts.map((a) => (a.id === alertId ? { ...a, read: true } : a)),
    }));
  }, []);

  const markAllAlertsRead = useCallback(() => {
    setState((prev) => ({
      ...prev,
      alerts: prev.alerts.map((a) => ({ ...a, read: true })),
    }));
  }, []);

  const toggleSimulateUncertainQr = useCallback(() => {
    setState((prev) => ({ ...prev, simulateUncertainQr: !prev.simulateUncertainQr }));
  }, []);

  const toggleOfflineMode = useCallback(() => {
    setState((prev) => ({ ...prev, isOffline: !prev.isOffline }));
  }, []);

  // F-FOP-09 & F-FOP-10 Acceptance Test Simulator
  const triggerDynamicEvent = useCallback((kind: DynamicEventKind) => {
    setState((prev) => {
      const now = Date.now();
      const acc = driverAccounts.find((d) => d.id === prev.driverId);
      const ctr = centerFor(acc?.centerId ?? centers[0].id);

      // F-FOP-10: 지자체 운영 종료 정리 (세션 비활성 + 예정 작업 취소 + 운송 중 적재 유지)
      if (kind === 'tenant_shutdown') {
        return {
          ...prev,
          session: prev.session ? { ...prev.session, active: false, endedAt: now } : null,
          routePlan: prev.routePlan
            ? {
                ...prev.routePlan,
                stops: prev.routePlan.stops.map((s) =>
                  s.status === 'pending' || s.status === 'arrived'
                    ? { ...s, status: 'cancelled' as const, cancelReason: '지자체 운영 종료로 자동 취소' }
                    : s,
                ),
              }
            : null,
          gpsCoordinate: null,
          gpsUpdatedAt: null,
          alerts: [
            {
              id: 'alert-shutdown-' + now,
              type: 'system',
              title: '지자체 운영 종료 · 세션 및 예정 작업 자동 취소',
              body: `진행 중 세션이 종료되고 미완료 예정 작업이 일괄 취소되었습니다. 트럭 적재 자전거(${prev.load.normalBikes.length + prev.load.faultBikes.length}대) 상태는 유지됩니다.`,
              timestamp: now,
              read: false,
            },
            ...prev.alerts,
          ],
        };
      }

      let nextStations = prev.stations;
      let nextBikes = prev.bikes;
      let prevPlanForRebuild = prev.routePlan;
      let alertTitle = '';
      let alertBody = '';
      let alertType: OperationalAlert['type'] = 'route_changed';
      let planNote = '';

      if (kind === 'citizen_return_surge') {
        // R-FOP-04: 이동 중(첫 QR 전) 목적지가 적정 범위로 진입해 작업 불필요 → 즉시 취소·스캔 차단·새 목적지 배정
        const firstPending = prev.routePlan?.stops.find(
          (s) => s.targetType === 'station' && (s.status === 'pending' || s.status === 'arrived'),
        );
        const target =
          (firstPending ? prev.stations.find((s) => s.id === firstPending.targetId) : undefined) ??
          prev.stations.find((s) => s.centerId === ctr.id && s.normalBikes < s.forecast.min) ??
          prev.stations.find((s) => s.centerId === ctr.id);
        if (target) {
          const midOptimal = Math.round((target.forecast.min + target.forecast.max) / 2);
          nextStations = prev.stations.map((s) => (s.id === target.id ? { ...s, normalBikes: midOptimal } : s));
          if (firstPending && prev.routePlan) {
            prevPlanForRebuild = {
              ...prev.routePlan,
              stops: prev.routePlan.stops.map((s) =>
                s.id === firstPending.id
                  ? {
                      ...s,
                      status: 'cancelled' as const,
                      cancelReason: `5분 재고 비교 적정 범위(${target.forecast.min}~${target.forecast.max}대) 진입으로 취소`,
                    }
                  : s,
              ),
            };
          }
          alertType = 'citizen_surge';
          alertTitle = `목적지 자동 취소 · ${target.name} 적정 범위 진입`;
          alertBody = `단체 반납·대여 변동으로 ${target.name} 재고가 ${target.normalBikes}대 → ${midOptimal}대(적정 ${target.forecast.min}~${target.forecast.max}대)가 되어 예정 작업을 즉시 취소하고 다음 목적지를 재배정했습니다.`;
          planNote = `${target.name} 적정 범위 진입 · 즉시 취소 및 동선 재계산`;
        }
      } else if (kind === 'urgent_fault_report') {
        const target =
          prev.stations.find((s) => s.centerId === ctr.id && s.faultBikes === 0) ??
          prev.stations.find((s) => s.centerId === ctr.id);
        if (target) {
          nextStations = prev.stations.map((s) =>
            s.id === target.id ? { ...s, faultBikes: s.faultBikes + 2 } : s,
          );
          const id1 = 'MDT-' + (2000 + (now % 900));
          const id2 = 'MDT-' + (2001 + (now % 900));
          const newBike1: BikeRecord = {
            id: id1,
            tenantId: ctr.tenantId,
            status: 'fault',
            rentalStatus: 'available',
            operationStatus: 'inspection',
            faultType: '브레이크 파손(긴급)',
            faultSeverity: 'high',
            linkedReportId: 'RPT-' + (3000 + (now % 900)),
            reportCategory: 'fault',
            reportSummary: '브레이크 레버 파손으로 운행 불가 (시민 신고)',
            reportedAt: now,
            locationType: 'station',
            locationId: target.id,
          };
          const newBike2: BikeRecord = {
            id: id2,
            tenantId: ctr.tenantId,
            status: 'fault',
            rentalStatus: 'available',
            operationStatus: 'inspection',
            faultType: '구동부 잠김(긴급)',
            faultSeverity: 'high',
            linkedReportId: 'RPT-' + (3001 + (now % 900)),
            reportCategory: 'fault',
            reportSummary: '뒷바퀴 잠김으로 대여소 거치 회수 필요',
            reportedAt: now,
            locationType: 'station',
            locationId: target.id,
          };
          nextBikes = [newBike1, newBike2, ...prev.bikes];
          alertType = 'urgent_fault';
          alertTitle = `긴급 고장 신고 · ${target.name} 2대`;
          alertBody = `${target.name}에 고장 자전거 2대(${id1}, ${id2})가 접수되어 2순위 회수 후보로 통합 노선을 재평가했습니다.`;
          planNote = `${target.name} 긴급 고장 신고 반영`;
        }
      } else {
        nextStations = prev.stations.map((s) =>
          s.centerId === ctr.id
            ? {
                ...s,
                forecast: {
                  ...s.forecast,
                  stale: false,
                  missing: false,
                  updatedAt: now,
                  windowLabel: '16:00~24:00',
                },
              }
            : s,
        );
        alertType = 'route_changed';
        alertTitle = 'AI 장기 적정 재고 예측이 수신되었어요';
        alertBody = `${ctr.name} 담당 대여소의 최신 적정 재고 범위(16:00~24:00)를 반영해 노선 유효성을 재검토했습니다.`;
        planNote = 'AI 최신 예측 범위 반영';
      }

      const nextPlan =
        prev.driverId && prev.session?.active
          ? buildServerRoutePlan({
              previousPlan: prevPlanForRebuild,
              center: ctr,
              driverId: prev.driverId,
              stations: nextStations,
              bikes: nextBikes,
              load: prev.load,
              origin: prev.gpsCoordinate ?? prev.lastQrLocation?.coordinate ?? ctr,
              skippedIds: prev.skippedStopIds,
              note: planNote,
              now,
            })
          : prev.routePlan;

      return {
        ...prev,
        stations: nextStations,
        bikes: nextBikes,
        routePlan: nextPlan,
        alerts: [
          {
            id: 'alert-dyn-' + now,
            type: alertType,
            title: alertTitle,
            body: alertBody,
            timestamp: now,
            read: false,
            planVersion: nextPlan?.version,
          },
          ...prev.alerts,
        ],
      };
    });
  }, []);

  const value: WorkerContextValue = {
    state,
    ready,
    driver,
    center,
    centerStations,
    unreadAlertsCount,
    login,
    completeOnboarding,
    logout,
    resetDemoData,
    startWorkSession,
    endWorkSession,
    refreshRoutePlan,
    skipRouteStop,
    requestCenterReturn,
    updateGpsLocation,
    selectWorkLocation,
    inspectQrBike,
    executeQrWork,
    reportFaultFound,
    reportNotFound,
    requeryUncertainQr,
    finishCurrentStop,
    markAlertRead,
    markAllAlertsRead,
    toggleSimulateUncertainQr,
    toggleOfflineMode,
    triggerDynamicEvent,
  };

  return <Context.Provider value={value}>{children}</Context.Provider>;
}

export function useWorker() {
  const ctx = useContext(Context);
  if (!ctx) throw new Error('WorkerProvider is required');
  return ctx;
}

export function useClock(active = true) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [active]);
  return now;
}
