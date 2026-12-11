import AsyncStorage from '@react-native-async-storage/async-storage';
import { router } from 'expo-router';
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { MapCoordinate } from './map-camera';
import { distanceMeters } from './map-location';
import {
  buildServerRoutePlan,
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
  MAX_TRUCK_CAPACITY,
  type ActiveWorkLocation,
  type BikeRecord,
  type Center,
  type DriverAccount,
  type DriverLoad,
  type LocationType,
  type OperationalAlert,
  type RoutePlan,
  type Station,
  type UncertainQrRequest,
  type WorkAction,
  type WorkLog,
  type WorkerScreen,
  type WorkSession,
} from './types';

const STORAGE_KEY = 'moduta-worker-state-v2';

export type WorkerState = {
  driverId: string | null;
  rememberMe: boolean;
  onboardingCompleted: boolean;
  session: WorkSession | null;
  // BE-02: Driver load persists even after work session ends
  load: DriverLoad;
  stations: Station[];
  bikes: BikeRecord[];
  routePlan: RoutePlan | null;
  skippedStopIds: string[];
  logs: WorkLog[];
  alerts: OperationalAlert[];
  gpsCoordinate: MapCoordinate | null;
  gpsUpdatedAt: number | null;
  lastQrLocation: { type: LocationType; id: string; name: string; coordinate: MapCoordinate; updatedAt: number } | null;
  activeLocation: ActiveWorkLocation | null;
  uncertainRequests: UncertainQrRequest[];
  simulateUncertainQr: boolean;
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
  };
}

export type QrSubmitOutcome =
  | { ok: true; status: 'success'; log: WorkLog; message: string }
  | { ok: false; status: 'uncertain'; request: UncertainQrRequest; message: string }
  | { ok: false; status: 'blocked'; message: string };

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
  startWorkSession: () => void;
  endWorkSession: () => { ok: true } | { ok: false; reason: string };
  refreshRoutePlan: (note?: string) => void;
  skipRouteStop: (targetId: string) => void;
  requestCenterReturn: () => void;
  updateGpsLocation: (coordinate: MapCoordinate) => void;
  selectWorkLocation: (type: LocationType, id: string, source?: ActiveWorkLocation['source']) => void;
  inspectQrBike: (rawCode: string) => { bike?: BikeRecord; inference?: QrInferenceResult; error?: string };
  executeQrWork: (bikeId: string, action: WorkAction) => QrSubmitOutcome;
  requeryUncertainQr: (requestId: string) => { ok: boolean; message: string };
  finishCurrentStop: (stopId: string) => { ok: true } | { ok: false; reason: string };
  markAlertRead: (alertId: string) => void;
  markAllAlertsRead: () => void;
  toggleSimulateUncertainQr: () => void;
  triggerDynamicEvent: (kind: 'citizen_return_surge' | 'urgent_fault_report' | 'ai_forecast_update') => void;
};

const Context = createContext<WorkerContextValue | null>(null);

export function openWorkerScreen(screen: WorkerScreen, params?: Record<string, string>) {
  router.push({ pathname: '/worker/[screen]', params: { screen, ...(params ?? {}) } });
}

export function WorkerProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<WorkerState>(createInitialState);
  const [ready, setReady] = useState(false);

  // Restore saved state on relaunch (BE-01 session restore, BE-02 load persistence)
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
            // Preserve actual load even if logged out or session ended (BE-02)
            load: parsed.load ?? base.load,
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
                  load: switchingDriver ? { normalBikes: [], faultBikes: [] } : prev.load,
                  origin: prev.gpsCoordinate ?? targetCenter,
                  skippedIds: [],
                }))
          : null;
      return {
        ...prev,
        driverId: match.id,
        rememberMe,
        session: nextSession,
        load: switchingDriver ? { normalBikes: [], faultBikes: [] } : prev.load,
        routePlan: nextPlan,
        activeLocation:
          nextPlan?.stops.find((s) => s.status !== 'completed')
            ? {
                type: nextPlan.stops.find((s) => s.status !== 'completed')!.targetType,
                id: nextPlan.stops.find((s) => s.status !== 'completed')!.targetId,
                source: 'manual',
              }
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

  const startWorkSession = useCallback(() => {
    setState((prev) => {
      if (!prev.driverId || prev.session?.active) return prev;
      const acc = driverAccounts.find((d) => d.id === prev.driverId);
      if (!acc) return prev;
      const ctr = centerFor(acc.centerId);
      const now = Date.now();
      const plan = buildServerRoutePlan({
        previousPlan: prev.routePlan,
        center: ctr,
        driverId: acc.id,
        stations: prev.stations,
        load: prev.load,
        origin: prev.gpsCoordinate ?? ctr,
        skippedIds: [],
        now,
      });
      const firstStop = plan.stops[0];
      return {
        ...prev,
        session: {
          id: 'sess-' + now,
          driverId: acc.id,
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
            title: `업무 시작 · 추천 동선 v${plan.version} 수신`,
            body:
              plan.stops.length > 0
                ? `첫 번째 방문지는 ${plan.stops[0].targetName}입니다.`
                : '현재 담당 권역 내 재배치 대기 작업이 없습니다.',
            timestamp: now,
            read: false,
            planVersion: plan.version,
          },
          ...prev.alerts,
        ],
      };
    });
  }, []);

  const endWorkSession = useCallback(() => {
    if (state.uncertainRequests.length > 0) {
      return {
        ok: false as const,
        reason: '응답이 불명확한 QR 처리 건이 있습니다. 먼저 상태를 재조회해 주세요.',
      };
    }
    setState((prev) => {
      if (!prev.session?.active) return prev;
      const now = Date.now();
      // PDF Page 3 & 6: End session releases unfinished reservations, keeps actual load & QR logs
      return {
        ...prev,
        session: { ...prev.session, active: false, endedAt: now },
        routePlan: null,
        skippedStopIds: [],
        alerts: [
          {
            id: 'alert-end-' + now,
            type: 'system',
            title: '업무 세션이 종료되었습니다',
            body: `미완료 예약이 해제되었으며 현재 적재 상태(정상 ${prev.load.normalBikes.length}대 · 고장 ${prev.load.faultBikes.length}대)와 QR 작업 이력은 유지됩니다.`,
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
        load: prev.load,
        origin: prev.gpsCoordinate ?? prev.lastQrLocation?.coordinate ?? ctr,
        skippedIds: prev.skippedStopIds,
        note,
      });
      return { ...prev, routePlan: plan };
    });
  }, []);

  const skipRouteStop = useCallback((targetId: string) => {
    setState((prev) => {
      if (!prev.driverId || !prev.session?.active) return prev;
      const acc = driverAccounts.find((d) => d.id === prev.driverId);
      if (!acc) return prev;
      const ctr = centerFor(acc.centerId);
      const skipped = prev.skippedStopIds.includes(targetId)
        ? prev.skippedStopIds
        : [...prev.skippedStopIds, targetId];
      const skippedName =
        prev.stations.find((s) => s.id === targetId)?.name ??
        (targetId === ctr.id ? ctr.name : '선택 방문지');
      const now = Date.now();
      const plan = buildServerRoutePlan({
        previousPlan: prev.routePlan
          ? {
              ...prev.routePlan,
              stops: prev.routePlan.stops.map((s) =>
                s.targetId === targetId ? { ...s, status: 'skipped' as const } : s,
              ),
            }
          : null,
        center: ctr,
        driverId: acc.id,
        stations: prev.stations,
        load: prev.load,
        origin: prev.gpsCoordinate ?? prev.lastQrLocation?.coordinate ?? ctr,
        skippedIds: skipped,
        note: `${skippedName} 건너뛰기 반영 · 다음 동선 재계산`,
        now,
      });
      return {
        ...prev,
        skippedStopIds: skipped,
        routePlan: plan,
        alerts: [
          {
            id: 'alert-skip-' + now,
            type: 'route_changed',
            title: `${skippedName} 예약을 해제하고 동선을 재계산했어요`,
            body: plan.stops[0]
              ? `다음 추천 방문지는 ${plan.stops[0].targetName}입니다 (계획 v${plan.version}).`
              : '남은 추천 방문지가 없습니다.',
            timestamp: now,
            read: false,
            planVersion: plan.version,
          },
          ...prev.alerts,
        ],
      };
    });
  }, []);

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
        load: prev.load,
        origin: prev.gpsCoordinate ?? prev.lastQrLocation?.coordinate ?? ctr,
        skippedIds: prev.skippedStopIds,
        includeCenterReturn: true,
        note: `${ctr.name} 복귀 일정이 경로에 포함되었습니다.`,
        now,
      });
      return {
        ...prev,
        routePlan: plan,
        activeLocation: { type: 'center', id: ctr.id, source: 'manual' },
      };
    });
  }, []);

  const updateGpsLocation = useCallback((coordinate: MapCoordinate) => {
    setState((prev) => {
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

      // PDF Section 20: GPS proximity marks arrival candidate, not confirmed work start
      const nextPlan =
        prev.routePlan && arrivalCandidate
          ? {
              ...prev.routePlan,
              stops: prev.routePlan.stops.map((stop) =>
                stop.targetId === arrivalCandidate.id && stop.status === 'pending'
                  ? { ...stop, status: 'arrived' as const }
                  : stop,
              ),
            }
          : prev.routePlan;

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

      // Determine active location: activeLocation -> lastQrLocation -> first route stop -> first station
      const locType: LocationType =
        state.activeLocation?.type ??
        state.lastQrLocation?.type ??
        state.routePlan?.stops[0]?.targetType ??
        'station';
      const locId: string =
        state.activeLocation?.id ??
        state.lastQrLocation?.id ??
        state.routePlan?.stops[0]?.targetId ??
        centerStations[0]?.id ??
        center.id;

      const station = locType === 'station' ? state.stations.find((s) => s.id === locId) : undefined;
      const inference = inferQrAction({
        bike,
        locationType: locType,
        locationId: locId,
        load: state.load,
        station,
        center,
      });
      return { bike, inference };
    },
    [center, centerStations, state.activeLocation, state.bikes, state.lastQrLocation, state.load, state.routePlan, state.stations],
  );

  const applyQrSuccess = useCallback(
    (
      prev: WorkerState,
      bikeId: string,
      action: WorkAction,
      locationType: LocationType,
      locationId: string,
      locationName: string,
      now: number,
      idempotencyKey: string,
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
          b.id === bikeId ? { ...b, status: 'normal', locationType: 'truck', locationId: drvId } : b,
        );
        nextStations = prev.stations.map((s) =>
          s.id === locationId ? { ...s, normalBikes: Math.max(0, s.normalBikes - 1) } : s,
        );
      } else if (action === 'fault_pickup') {
        faultSet.add(bikeId);
        nextBikes = prev.bikes.map((b) =>
          b.id === bikeId
            ? { ...b, status: 'fault', faultType: b.faultType ?? '현장 고장 판정', locationType: 'truck', locationId: drvId }
            : b,
        );
        nextStations = prev.stations.map((s) =>
          s.id === locationId ? { ...s, faultBikes: Math.max(0, s.faultBikes - 1) } : s,
        );
      } else if (action === 'normal_deploy') {
        normalSet.delete(bikeId);
        nextBikes = prev.bikes.map((b) =>
          b.id === bikeId ? { ...b, status: 'normal', locationType: 'station', locationId } : b,
        );
        nextStations = prev.stations.map((s) =>
          s.id === locationId ? { ...s, normalBikes: Math.min(s.capacity, s.normalBikes + 1) } : s,
        );
      } else if (action === 'center_unload_fault') {
        faultSet.delete(bikeId);
        nextBikes = prev.bikes.map((b) =>
          b.id === bikeId ? { ...b, status: 'fault', locationType: 'center', locationId: ctr.id } : b,
        );
      } else if (action === 'center_unload_normal') {
        normalSet.delete(bikeId);
        nextBikes = prev.bikes.map((b) =>
          b.id === bikeId ? { ...b, status: 'normal', locationType: 'center', locationId: ctr.id } : b,
        );
      } else if (action === 'center_load_normal') {
        normalSet.add(bikeId);
        nextBikes = prev.bikes.map((b) =>
          b.id === bikeId ? { ...b, status: 'normal', locationType: 'truck', locationId: drvId } : b,
        );
      }

      const locCoord: MapCoordinate =
        locationType === 'center'
          ? { latitude: ctr.latitude, longitude: ctr.longitude }
          : (() => {
              const st = nextStations.find((s) => s.id === locationId);
              return st ? { latitude: st.latitude, longitude: st.longitude } : { latitude: ctr.latitude, longitude: ctr.longitude };
            })();

      // First QR API success confirms stop is in_progress and increments actual count
      const nextPlan = prev.routePlan
        ? {
            ...prev.routePlan,
            stops: prev.routePlan.stops.map((stop) =>
              stop.targetType === locationType && stop.targetId === locationId
                ? incrementStopActual(stop, action)
                : stop,
            ),
          }
        : null;

      const log: WorkLog = {
        id: 'log-' + now + '-' + Math.floor(Math.random() * 1000),
        idempotencyKey,
        bikeId,
        action,
        driverId: drvId,
        locationType,
        locationId,
        locationName,
        timestamp: now,
        status: 'success',
      };

      const next: WorkerState = {
        ...prev,
        load: { normalBikes: Array.from(normalSet), faultBikes: Array.from(faultSet) },
        bikes: nextBikes,
        stations: nextStations,
        routePlan: nextPlan,
        logs: [log, ...prev.logs],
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

  const executeQrWork = useCallback(
    (bikeId: string, action: WorkAction): QrSubmitOutcome => {
      if (!state.driverId) {
        return { ok: false, status: 'blocked', message: '먼저 기사 계정으로 로그인해 주세요.' };
      }
      if (!state.session?.active) {
        return { ok: false, status: 'blocked', message: '홈 화면에서 업무를 시작한 뒤 QR 작업을 진행할 수 있어요.' };
      }

      const locType: LocationType =
        state.activeLocation?.type ??
        state.lastQrLocation?.type ??
        state.routePlan?.stops[0]?.targetType ??
        'station';
      const locId: string =
        state.activeLocation?.id ??
        state.lastQrLocation?.id ??
        state.routePlan?.stops[0]?.targetId ??
        centerStations[0]?.id ??
        center.id;

      const station = locType === 'station' ? state.stations.find((s) => s.id === locId) : undefined;
      const locationName = locType === 'center' ? center.name : (station?.name ?? '알 수 없는 대여소');

      // Re-validate physical constraints before commit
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
      if (action === 'center_unload_fault' && locType !== 'center') {
        return { ok: false, status: 'blocked', message: '고장 자전거는 소속 센터에서만 하차할 수 있습니다.' };
      }

      // Idempotency check: prevent duplicate scan of same bike+action within 8 seconds
      const now = Date.now();
      const recentDuplicate = state.logs.find(
        (l) => l.bikeId === bikeId && l.action === action && now - l.timestamp < 8000,
      );
      if (recentDuplicate) {
        return { ok: false, status: 'blocked', message: `자전거 ${bikeId}는 방금 동일 작업으로 처리되었습니다.` };
      }

      // PDF Page 8: On failure or uncertain response, do NOT show success — require re-query!
      if (state.simulateUncertainQr) {
        const req: UncertainQrRequest = {
          id: 'unc-' + now,
          bikeId,
          action,
          locationType: locType,
          locationId: locId,
          locationName,
          requestedAt: now,
          willResolveTo: 'success',
          message: '서버 응답을 확인하지 못했어요. 성공으로 가정하지 말고 상태를 재조회해 주세요.',
        };
        setState((prev) => ({
          ...prev,
          uncertainRequests: [req, ...prev.uncertainRequests],
        }));
        return {
          ok: false,
          status: 'uncertain',
          request: req,
          message: req.message,
        };
      }

      const idempotencyKey = `${state.driverId}:${bikeId}:${action}:${Math.floor(now / 5000)}`;
      let createdLog: WorkLog | null = null;
      setState((prev) => {
        const result = applyQrSuccess(prev, bikeId, action, locType, locId, locationName, now, idempotencyKey);
        createdLog = result.log;
        return result.next;
      });

      return {
        ok: true,
        status: 'success',
        log: createdLog ?? {
          id: 'log-' + now,
          idempotencyKey,
          bikeId,
          action,
          driverId: state.driverId,
          locationType: locType,
          locationId: locId,
          locationName,
          timestamp: now,
          status: 'success',
        },
        message: `${bikeId} 처리 완료 · 재고와 적재량이 갱신되었어요.`,
      };
    },
    [
      applyQrSuccess,
      center.id,
      center.name,
      centerStations,
      state.activeLocation,
      state.driverId,
      state.lastQrLocation,
      state.load.faultBikes.length,
      state.load.normalBikes,
      state.logs,
      state.routePlan,
      state.session?.active,
      state.simulateUncertainQr,
      state.stations,
    ],
  );

  const requeryUncertainQr = useCallback(
    (requestId: string) => {
      const target = state.uncertainRequests.find((r) => r.id === requestId);
      if (!target) return { ok: false, message: '재조회할 요청을 찾을 수 없습니다.' };
      const now = Date.now();
      setState((prev) => {
        const remaining = prev.uncertainRequests.filter((r) => r.id !== requestId);
        if (target.willResolveTo === 'failed') {
          return { ...prev, uncertainRequests: remaining };
        }
        const { next } = applyQrSuccess(
          { ...prev, uncertainRequests: remaining },
          target.bikeId,
          target.action,
          target.locationType,
          target.locationId,
          target.locationName,
          now,
          'requery-' + target.id,
        );
        return next;
      });
      return {
        ok: true,
        message: `${target.bikeId} 서버 처리 완료를 확인하고 적재량·이력에 반영했어요.`,
      };
    },
    [applyQrSuccess, state.uncertainRequests],
  );

  const finishCurrentStop = useCallback(
    (stopId: string) => {
      if (state.uncertainRequests.length > 0) {
        return {
          ok: false as const,
          reason: '미처리 응답 확인 건이 남아 있습니다. 상태를 재조회한 뒤 방문을 종료해 주세요.',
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
        // Mark finished stop as completed (kept at top of bus-route diagram) and recalculate upcoming stops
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
          load: prev.load,
          origin: prev.gpsCoordinate ?? prev.lastQrLocation?.coordinate ?? ctr,
          skippedIds: nextSkipped,
          note: `${stop.targetName} 방문 완료 · 다음 추천 동선 갱신`,
          now,
        });
        const nextFirst = nextPlan.stops.find((s) => s.status !== 'completed');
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
              title: `${stop.targetName} 방문을 종료했어요`,
              body: nextFirst
                ? `다음 추천 방문지: ${nextFirst.targetName} (계획 v${nextPlan.version})`
                : '예정된 다음 방문지가 없습니다.',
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
    [state.uncertainRequests.length],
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

  // PDF Page 6 & 10 Acceptance Test Scenarios
  const triggerDynamicEvent = useCallback(
    (kind: 'citizen_return_surge' | 'urgent_fault_report' | 'ai_forecast_update') => {
      setState((prev) => {
        const now = Date.now();
        const acc = driverAccounts.find((d) => d.id === prev.driverId);
        const ctr = centerFor(acc?.centerId ?? centers[0].id);
        let nextStations = prev.stations;
        let nextBikes = prev.bikes;
        let alertTitle = '';
        let alertBody = '';
        let alertType: OperationalAlert['type'] = 'route_changed';
        let planNote = '';

        if (kind === 'citizen_return_surge') {
          // PDF Page 6 Section 18: Shortage station receives 50 citizen returns -> becomes surplus -> cancel deploy & re-evaluate
          const target =
            prev.stations.find((s) => s.centerId === ctr.id && s.normalBikes < s.forecast.min) ??
            prev.stations.find((s) => s.centerId === ctr.id);
          if (target) {
            const newCount = Math.min(target.capacity, target.normalBikes + 28);
            nextStations = prev.stations.map((s) =>
              s.id === target.id ? { ...s, normalBikes: newCount } : s,
            );
            alertType = 'citizen_surge';
            alertTitle = `대규모 시민 반납 · ${target.name} 배치 취소`;
            alertBody = `${target.name} 재고가 ${target.normalBikes}대 → ${newCount}대로 급증해 기존 배치 업무를 취소하고 새 동선을 재계산했습니다.`;
            planNote = `${target.name} 대규모 반납 반영 · 배치 취소 및 동선 재평가`;
          }
        } else if (kind === 'urgent_fault_report') {
          const target =
            prev.stations.find((s) => s.centerId === ctr.id && s.faultBikes === 0) ??
            prev.stations.find((s) => s.centerId === ctr.id);
          if (target) {
            nextStations = prev.stations.map((s) =>
              s.id === target.id ? { ...s, faultBikes: s.faultBikes + 2 } : s,
            );
            const newBike1: BikeRecord = {
              id: 'MDT-' + (2000 + (now % 900)),
              status: 'fault',
              faultType: '브레이크 파손(긴급)',
              faultSeverity: 'high',
              reportedAt: now,
              locationType: 'station',
              locationId: target.id,
            };
            const newBike2: BikeRecord = {
              id: 'MDT-' + (2001 + (now % 900)),
              status: 'fault',
              faultType: '구동부 잠김(긴급)',
              faultSeverity: 'high',
              reportedAt: now,
              locationType: 'station',
              locationId: target.id,
            };
            nextBikes = [newBike1, newBike2, ...prev.bikes];
            alertType = 'urgent_fault';
            alertTitle = `긴급 고장 신고 · ${target.name} 2대`;
            alertBody = `${target.name}에 고장 자전거 2대(${newBike1.id}, ${newBike2.id})가 접수되어 회수 우선순위를 재평가했습니다.`;
            planNote = `${target.name} 긴급 고장 신고 반영`;
          }
        } else {
          // AI forecast update refreshes stale stations
          nextStations = prev.stations.map((s) =>
            s.centerId === ctr.id
              ? {
                  ...s,
                  forecast: {
                    ...s.forecast,
                    stale: false,
                    missing: false,
                    updatedAt: now,
                    windowLabel: '최신 예측 반영',
                  },
                }
              : s,
          );
          alertType = 'route_changed';
          alertTitle = 'AI 적정 재고 범위가 최신화되었어요';
          alertBody = `${ctr.name} 담당 대여소의 최신 적정 재고 목표를 반영해 추천 계획의 유효성을 재검토했습니다.`;
          planNote = 'AI 최신 예측 범위 반영';
        }

        const nextPlan =
          prev.driverId && prev.session?.active
            ? buildServerRoutePlan({
                previousPlan: prev.routePlan,
                center: ctr,
                driverId: prev.driverId,
                stations: nextStations,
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
    },
    [],
  );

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
    requeryUncertainQr,
    finishCurrentStop,
    markAlertRead,
    markAllAlertsRead,
    toggleSimulateUncertainQr,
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
