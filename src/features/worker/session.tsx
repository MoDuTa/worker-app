import AsyncStorage from '@react-native-async-storage/async-storage';
import { router } from 'expo-router';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  createScanUuid,
  endpointForAction,
  validateFaultMemo,
  validateNotFoundMemo,
  validateSkipReason,
} from './api';
import type { MapCoordinate } from './map-camera';
import { distanceMeters, readMapLocation } from './map-location';
import {
  buildServerRoutePlan,
  getCurrentActiveStop,
  getInProgressStop,
  incrementStopActual,
  inferQrAction,
  isActiveStopStatus,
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
  type TenantShutdownNotice,
  type UncertainQrRequest,
  type WorkAction,
  type WorkLog,
  type WorkerScreen,
  type WorkSession,
} from './types';

const STORAGE_KEY = 'moduta-worker-state-v3';

export type WorkerState = {
  driverId: string | null;
  ownerDriverId: string | null; // 업무 상태(세션·동선·적재) 소유 기사 ID — 로그아웃/계정 전환 시 분리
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
  tenantShutdownNotice: TenantShutdownNotice | null;
  simulateUncertainQr: boolean;
  isOffline: boolean;
};

function isLoadingAction(action: WorkAction): boolean {
  return action === 'normal_pickup' || action === 'fault_pickup' || action === 'center_load_normal';
}

function countPendingLoads(st: WorkerState): number {
  if (!st.driverId || !st.session?.active) return 0;
  return st.uncertainRequests.filter(
    (r) => r.driverId === st.driverId && r.sessionId === st.session?.id && isLoadingAction(r.action),
  ).length;
}

function buildDriverCleanOperationalState(
  match: DriverAccount,
  stations: Station[],
  bikes: BikeRecord[],
  now: number,
) {
  const targetCenter = centerFor(match.centerId);
  const ownedLoad: DriverLoad = {
    normalBikes: bikes
      .filter((b) => b.locationType === 'truck' && b.locationId === match.id && b.status === 'normal')
      .map((b) => b.id),
    faultBikes: bikes
      .filter((b) => b.locationType === 'truck' && b.locationId === match.id && b.status === 'fault')
      .map((b) => b.id),
  };
  const session: WorkSession = {
    id: 'sess-login-' + now,
    driverId: match.id,
    centerId: targetCenter.id,
    startedAt: now,
    active: true,
  };
  const routePlan =
    match.id === 'driver-01'
      ? createSeedRoutePlanA(now)
      : buildServerRoutePlan({
          previousPlan: null,
          center: targetCenter,
          driverId: match.id,
          stations,
          bikes,
          load: ownedLoad,
          origin: targetCenter,
          skippedIds: [],
          now,
        });
  const firstActive = getCurrentActiveStop(routePlan);
  const activeLocation: ActiveWorkLocation = firstActive
    ? { type: firstActive.targetType, id: firstActive.targetId, source: 'manual' }
    : {
        type: 'station',
        id: stations.find((s) => s.centerId === targetCenter.id)?.id ?? targetCenter.id,
        source: 'manual',
      };
  return { session, load: ownedLoad, routePlan, activeLocation };
}

function createInitialState(): WorkerState {
  const baseNow = Date.now();
  return {
    driverId: 'driver-01',
    ownerDriverId: 'driver-01',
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
    tenantShutdownNotice: null,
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
  storageError: string | null;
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
  finishCurrentStop: (
    stopId: string,
    options?: { preserveActiveLocation?: boolean },
  ) => { ok: true; preservedLocationValid?: boolean; nextStopName?: string } | { ok: false; reason: string };
  markAlertRead: (alertId: string) => void;
  markAllAlertsRead: () => void;
  toggleSimulateUncertainQr: () => void;
  toggleOfflineMode: () => void;
  toggleTenantShutdownNotice: () => void;
  triggerDynamicEvent: (kind: DynamicEventKind) => void;
};

const Context = createContext<WorkerContextValue | null>(null);

export function openWorkerScreen(screen: WorkerScreen, params?: Record<string, string>) {
  router.push({ pathname: '/worker/[screen]', params: { screen, ...(params ?? {}) } });
}

export function WorkerProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<WorkerState>(createInitialState);
  const [ready, setReady] = useState(false);
  const [storageError, setStorageError] = useState<string | null>(null);
  const liveStateRef = useRef<WorkerState>(state);
  const storageCanWriteRef = useRef(false);

  useEffect(() => {
    liveStateRef.current = state;
  }, [state]);

  // Restore saved state on relaunch — distinguish first run (raw === null) vs storage/parse failure
  // so transient read errors NEVER overwrite existing stored local history/load/pending QR work.
  useEffect(() => {
    let active = true;
    async function restore() {
      try {
        const raw = await AsyncStorage.getItem(STORAGE_KEY);
        if (!active) return;
        if (raw === null) {
          storageCanWriteRef.current = true;
          setStorageError(null);
          return;
        }
        const parsed: unknown = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          throw new Error('Invalid persisted worker snapshot');
        }
        const snapshot = parsed as Partial<WorkerState>;
        const keepLogin = !!snapshot.driverId && snapshot.rememberMe !== false;
        const ownerId = snapshot.ownerDriverId ?? snapshot.driverId ?? 'driver-01';
        storageCanWriteRef.current = true;
        setStorageError(null);
        setState((base) => {
          const restored: WorkerState = {
            ...base,
            ...snapshot,
            ownerDriverId: ownerId,
            driverId: keepLogin ? (snapshot.driverId ?? null) : null,
            onboardingCompleted: keepLogin && snapshot.onboardingCompleted === true,
            load: snapshot.load ?? base.load,
            notFoundReports: snapshot.notFoundReports ?? [],
            uncertainRequests: (snapshot.uncertainRequests ?? []).map((req) => ({
              ...req,
              driverId: req.driverId ?? ownerId,
              sessionId: req.sessionId ?? snapshot.session?.id ?? '',
            })),
          };
          liveStateRef.current = restored;
          return restored;
        });
      } catch {
        // Do NOT overwrite STORAGE_KEY when read/parse failed so existing local data is protected
        storageCanWriteRef.current = false;
        if (active) {
          setStorageError(
            '저장된 로컬 업무 상태를 읽지 못했습니다. 기존 데이터 보호를 위해 자동 저장을 일시 중지했습니다.',
          );
        }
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
    if (!ready || !storageCanWriteRef.current) return;
    const toSave: WorkerState = {
      ...state,
      driverId: state.rememberMe ? state.driverId : null,
      ownerDriverId: state.ownerDriverId,
      onboardingCompleted: state.rememberMe ? state.onboardingCompleted : false,
    };
    void AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(toSave)).catch(() => {
      setStorageError('로컬 상태 저장에 실패했습니다. 저장 공간을 확인해 주세요.');
    });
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

      const priorBike = prev.bikes.find((b) => b.id === bikeId);

      if (action === 'normal_pickup') {
        normalSet.add(bikeId);
        const deductStationId = priorBike?.locationType === 'station' ? priorBike.locationId : locationId;
        nextBikes = prev.bikes.map((b) =>
          b.id === bikeId
            ? { ...b, status: 'normal', rentalStatus: 'in_transit', locationType: 'truck', locationId: drvId }
            : b,
        );
        nextStations = prev.stations.map((s) =>
          s.id === deductStationId ? { ...s, normalBikes: Math.max(0, s.normalBikes - 1) } : s,
        );
      } else if (action === 'fault_pickup') {
        faultSet.add(bikeId);
        // 작업 전 자전거의 실제 보관 위치와 기존 재고 분류(정상 vs 고장)를 기준으로 차감
        const deductStationId = priorBike?.locationType === 'station' ? priorBike.locationId : locationId;
        const wasNormal = priorBike?.status === 'normal';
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
        nextStations = prev.stations.map((s) => {
          if (s.id !== deductStationId) return s;
          return wasNormal
            ? { ...s, normalBikes: Math.max(0, s.normalBikes - 1) }
            : { ...s, faultBikes: Math.max(0, s.faultBikes - 1) };
        });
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

  // Idempotent settlement helper for both auto-recovery and manual re-query:
  // ensures each UUID mutates inventory/load/stops at most ONCE, and never applies after session end or capacity overflow.
  const settleUncertainInState = useCallback(
    (
      prev: WorkerState,
      requestId: string,
      now: number,
      confirmNote: string,
      failNote: string,
    ): { next: WorkerState; status: 'confirmed' | 'failed' | 'already_settled' | 'missing'; bikeId?: string; detail: string } => {
      const req = prev.uncertainRequests.find((r) => r.id === requestId);
      if (!req) {
        return { next: prev, status: 'missing', detail: '이미 정산되었거나 존재하지 않는 요청입니다.' };
      }

      const remaining = prev.uncertainRequests.filter((r) => r.id !== requestId);
      const existingLog = prev.logs.find((l) => l.scanUuid === req.scanUuid);

      // Idempotency guard: if this UUID was already confirmed or failed, remove queue item without re-applying
      if (existingLog && (existingLog.status === 'confirmed' || existingLog.status === 'failed')) {
        return {
          next: { ...prev, uncertainRequests: remaining },
          status: 'already_settled',
          bikeId: req.bikeId,
          detail:
            existingLog.status === 'confirmed'
              ? `${req.bikeId} 요청(UUID ${req.scanUuid.slice(0, 8)}…)은 이미 확정 반영되었습니다.`
              : `${req.bikeId} 요청(UUID ${req.scanUuid.slice(0, 8)}…)은 이미 미반영 실패로 정산되었습니다.`,
        };
      }

      // Session / driver ownership guard: ended session or switched driver must never mutate load/inventory
      const sessionValid =
        !!prev.session?.active &&
        prev.session.id === req.sessionId &&
        prev.driverId === req.driverId;
      if (!sessionValid) {
        const next: WorkerState = {
          ...prev,
          uncertainRequests: remaining,
          logs: prev.logs.map((l) =>
            l.scanUuid === req.scanUuid
              ? { ...l, status: 'failed' as const, note: '세션 종료 또는 계정 전환으로 미반영 정산' }
              : l,
          ),
        };
        return {
          next,
          status: 'failed',
          bikeId: req.bikeId,
          detail: `${req.bikeId} 요청은 세션이 종료되어 적재·재고에 반영하지 않고 실패 정산했습니다.`,
        };
      }

      if (req.willResolveTo === 'failed') {
        const next: WorkerState = {
          ...prev,
          uncertainRequests: remaining,
          logs: prev.logs.map((l) =>
            l.scanUuid === req.scanUuid ? { ...l, status: 'failed' as const, note: failNote } : l,
          ),
        };
        return {
          next,
          status: 'failed',
          bikeId: req.bikeId,
          detail: `${req.bikeId} 재조회 결과 서버에 반영되지 않아 실패로 정산했습니다.`,
        };
      }

      // Capacity guard on delayed confirmation: never exceed MAX_TRUCK_CAPACITY
      const confirmedTotal = prev.load.normalBikes.length + prev.load.faultBikes.length;
      if (isLoadingAction(req.action) && confirmedTotal >= MAX_TRUCK_CAPACITY) {
        const next: WorkerState = {
          ...prev,
          uncertainRequests: remaining,
          logs: prev.logs.map((l) =>
            l.scanUuid === req.scanUuid
              ? { ...l, status: 'failed' as const, note: `최대 적재량(${MAX_TRUCK_CAPACITY}대) 초과로 미반영 정산` }
              : l,
          ),
        };
        return {
          next,
          status: 'failed',
          bikeId: req.bikeId,
          detail: `${req.bikeId} 확정 시 최대 적재량(${MAX_TRUCK_CAPACITY}대)을 초과하여 반영하지 않았습니다.`,
        };
      }

      const { next } = applyQrConfirmed(
        { ...prev, uncertainRequests: remaining },
        req.bikeId,
        req.action,
        req.locationType,
        req.locationId,
        req.locationName,
        now,
        req.scanUuid,
        confirmNote,
      );
      return {
        next,
        status: 'confirmed',
        bikeId: req.bikeId,
        detail: `${req.bikeId} 동일 UUID 재조회로 서버 반영 확정을 확인했습니다.`,
      };
    },
    [applyQrConfirmed],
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

        let working = prev;
        const confirmedBikes: string[] = [];
        const failedBikes: string[] = [];
        for (const req of due) {
          const settled = settleUncertainInState(
            working,
            req.id,
            now,
            '30초 자동 확인 완료 (F-FOP-11)',
            '자동 재확인 결과 미반영 실패',
          );
          working = settled.next;
          if (settled.status === 'confirmed') confirmedBikes.push(req.bikeId);
          else if (settled.status === 'failed') failedBikes.push(req.bikeId);
        }

        if (confirmedBikes.length === 0 && failedBikes.length === 0) {
          liveStateRef.current = working;
          return working;
        }

        const next: WorkerState = {
          ...working,
          alerts: [
            {
              id: 'alert-auto-qr-' + now,
              type: 'system',
              title: `미확정 QR ${confirmedBikes.length + failedBikes.length}건 자동 정산 완료`,
              body: [
                confirmedBikes.length > 0 ? `확정: ${confirmedBikes.join(', ')}` : '',
                failedBikes.length > 0 ? `미반영 실패: ${failedBikes.join(', ')}` : '',
              ]
                .filter(Boolean)
                .join(' · '),
              timestamp: now,
              read: false,
            },
            ...working.alerts,
          ],
        };
        liveStateRef.current = next;
        return next;
      });
    }, 5000);
    return () => clearInterval(timer);
  }, [ready, settleUncertainInState, state.isOffline, state.uncertainRequests.length]);

  const login = useCallback((loginId: string, password: string, rememberMe: boolean) => {
    const trimmed = loginId.trim().toLowerCase();
    const match = driverAccounts.find((d) => d.loginId === trimmed && d.password === password);
    if (!match) {
      return { ok: false as const, error: '기사 계정 또는 비밀번호가 맞지 않아요.' };
    }
    setState((prev) => {
      const now = Date.now();
      // 로그인 표시 상태(driverId)가 null이어도 업무 상태 소유자(ownerDriverId)를 기준으로 동일 기사 여부를 판정
      const switchingDriver = prev.ownerDriverId !== match.id;
      if (switchingDriver) {
        const clean = buildDriverCleanOperationalState(match, prev.stations, prev.bikes, now);
        const next: WorkerState = {
          ...prev,
          driverId: match.id,
          ownerDriverId: match.id,
          rememberMe,
          session: clean.session,
          load: clean.load,
          routePlan: clean.routePlan,
          skippedStopIds: [],
          uncertainRequests: [],
          gpsCoordinate: null,
          gpsUpdatedAt: null,
          lastQrLocation: null,
          activeLocation: clean.activeLocation,
        };
        liveStateRef.current = next;
        return next;
      }

      const targetCenter = centerFor(match.centerId);
      const nextPlan =
        prev.session?.active
          ? prev.routePlan ??
            (match.id === 'driver-01'
              ? createSeedRoutePlanA(now)
              : buildServerRoutePlan({
                  previousPlan: null,
                  center: targetCenter,
                  driverId: match.id,
                  stations: prev.stations,
                  bikes: prev.bikes,
                  load: prev.load,
                  origin: prev.gpsCoordinate ?? targetCenter,
                  skippedIds: prev.skippedStopIds,
                  now,
                }))
          : null;
      const firstActive = getCurrentActiveStop(nextPlan);
      const next: WorkerState = {
        ...prev,
        driverId: match.id,
        ownerDriverId: match.id,
        rememberMe,
        routePlan: nextPlan,
        activeLocation:
          prev.activeLocation ??
          (firstActive
            ? { type: firstActive.targetType, id: firstActive.targetId, source: 'manual' }
            : {
                type: 'station',
                id: prev.stations.find((s) => s.centerId === targetCenter.id)?.id ?? targetCenter.id,
                source: 'manual',
              }),
      };
      liveStateRef.current = next;
      return next;
    });
    return { ok: true as const };
  }, []);

  const completeOnboarding = useCallback(() => {
    setState((prev) => {
      const next = { ...prev, onboardingCompleted: true };
      liveStateRef.current = next;
      return next;
    });
  }, []);

  const logout = useCallback(() => {
    setState((prev) => {
      const next: WorkerState = {
        ...prev,
        driverId: null,
        onboardingCompleted: false,
        rememberMe: false,
      };
      liveStateRef.current = next;
      return next;
    });
  }, []);

  const resetDemoData = useCallback(() => {
    storageCanWriteRef.current = true;
    setStorageError(null);
    const fresh = createInitialState();
    setState((prev) => {
      const currentDriver = driverAccounts.find((d) => d.id === prev.driverId);
      if (!currentDriver || currentDriver.id === 'driver-01') {
        const next: WorkerState = {
          ...fresh,
          driverId: prev.driverId,
          ownerDriverId: prev.driverId ?? 'driver-01',
          rememberMe: prev.rememberMe,
          onboardingCompleted: prev.onboardingCompleted,
        };
        liveStateRef.current = next;
        return next;
      }
      const clean = buildDriverCleanOperationalState(currentDriver, fresh.stations, fresh.bikes, Date.now());
      const next: WorkerState = {
        ...fresh,
        driverId: currentDriver.id,
        ownerDriverId: currentDriver.id,
        rememberMe: prev.rememberMe,
        onboardingCompleted: prev.onboardingCompleted,
        session: clean.session,
        load: clean.load,
        routePlan: clean.routePlan,
        lastQrLocation: null,
        activeLocation: clean.activeLocation,
      };
      liveStateRef.current = next;
      return next;
    });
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

  // F-FOP-05 A1·E2 & NF-FOP-02: 작업 중 방문·미확정 QR 0건 확인 → 비활성 종료, 예정 작업 취소, GPS 수집 중단, 적재량 유지
  const endWorkSession = useCallback(() => {
    const inProgress = getInProgressStop(state.routePlan);
    if (inProgress) {
      return {
        ok: false as const,
        reason: `"${inProgress.targetName}" 작업이 진행 중입니다. 먼저 '대여소 작업 완료'를 누른 뒤 업무를 종료해 주세요.`,
      };
    }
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
  }, [state.routePlan, state.uncertainRequests.length]);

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
        activeLocation:
          arrivalCandidate && prev.activeLocation?.source !== 'manual'
            ? { type: arrivalCandidate.type, id: arrivalCandidate.id, source: 'gps_candidate' }
            : prev.activeLocation,
      };
    });
  }, []);

  // NF-FOP-02: 활성 업무 세션 동안만 GPS 위치 조회 연결 (세션 종료 시 즉시 중단, 조회 실패 시 기존 수동 선택 유지)
  useEffect(() => {
    if (!ready || !state.session?.active || !state.session?.id) return;
    const activeSessionId = state.session.id;
    let cancelled = false;

    const pollLocation = async () => {
      const result = await readMapLocation();
      if (cancelled) return;
      if ('coordinate' in result) {
        const cur = liveStateRef.current;
        if (cur.session?.active && cur.session.id === activeSessionId) {
          updateGpsLocation(result.coordinate);
        }
      }
    };

    void pollLocation();
    const timer = setInterval(() => {
      void pollLocation();
    }, 30_000);

    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [ready, state.session?.active, state.session?.id, updateGpsLocation]);

  const selectWorkLocation = useCallback(
    (type: LocationType, id: string, source: ActiveWorkLocation['source'] = 'manual') => {
      setState((prev) => {
        const next: WorkerState = {
          ...prev,
          activeLocation: { type, id, source },
        };
        liveStateRef.current = next;
        return next;
      });
    },
    [],
  );

  const inspectQrBike = useCallback(
    (rawCode: string): { bike?: BikeRecord; inference?: QrInferenceResult; error?: string } => {
      const cur = liveStateRef.current;
      const code = normalizeBikeCode(rawCode);
      if (!code) return { error: '자전거 QR 번호를 입력해 주세요.' };
      const bike = cur.bikes.find((b) => b.id === code);
      if (!bike) {
        return { error: `등록되지 않은 자전거(${code})입니다. 현장 QR 번호를 확인해 주세요.` };
      }

      const loc = resolveActiveLocation(cur);
      const station = loc.type === 'station' ? cur.stations.find((s) => s.id === loc.id) : undefined;
      const inference = inferQrAction({
        bike,
        locationType: loc.type,
        locationId: loc.id,
        load: cur.load,
        station,
        center,
      });
      return { bike, inference };
    },
    [center, resolveActiveLocation],
  );

  // S1, F-FOP-07, F-FOP-08: 공통 검증 + 오프라인 차단 + 미완료/처리중 이탈 차단 + 취소 대여소 차단 + UUID 멱등 처리
  const executeQrWork = useCallback(
    (bikeId: string, action: WorkAction): QrSubmitOutcome => {
      const cur = liveStateRef.current;
      if (cur.isOffline) {
        return {
          ok: false,
          status: 'offline',
          message: '통신이 단절된 오프라인 상태에서는 신규 QR 스캔을 전송할 수 없습니다. 온라인 연결 후 스캔해 주세요.',
        };
      }
      if (!cur.driverId) {
        return { ok: false, status: 'blocked', message: '먼저 기사 계정으로 로그인해 주세요.' };
      }
      if (!cur.session?.active) {
        return { ok: false, status: 'blocked', message: '홈 화면에서 업무를 시작한 뒤 QR 작업을 진행할 수 있어요.' };
      }

      const loc = resolveActiveLocation(cur);
      const station = loc.type === 'station' ? cur.stations.find((s) => s.id === loc.id) : undefined;
      const locationName = loc.type === 'center' ? center.name : (station?.name ?? '알 수 없는 대여소');

      // R-FOP-05 / S1 E2: 다른 대여소에 방문 완료하지 않은(작업 중) 방문이 있으면 B 대여소 스캔 차단
      const inProgressStop = getInProgressStop(cur.routePlan);
      if (inProgressStop && (inProgressStop.targetType !== loc.type || inProgressStop.targetId !== loc.id)) {
        return {
          ok: false,
          status: 'unfinished_stop_conflict',
          conflictStopId: inProgressStop.id,
          conflictStopName: inProgressStop.targetName,
          message: `"${inProgressStop.targetName}" 작업이 완료되었나요? 완료되지 않았나요? 이전 방문을 먼저 완료 확정해야 ${locationName} QR 스캔을 진행할 수 있습니다.`,
        };
      }

      // 첫 QR이 처리 중(processing)인 다른 방문이 남아 있으면 해당 방문 이탈 스캔도 차단 (실패 정산 시 자동 해제)
      const pendingOtherLoc = cur.uncertainRequests.find(
        (r) =>
          r.driverId === cur.driverId &&
          r.sessionId === cur.session?.id &&
          (r.locationType !== loc.type || r.locationId !== loc.id),
      );
      if (pendingOtherLoc) {
        return {
          ok: false,
          status: 'blocked',
          message: `"${pendingOtherLoc.locationName}"의 첫 QR 요청(${pendingOtherLoc.bikeId})이 아직 처리 중입니다. 상태 재조회로 결과를 먼저 확인한 뒤 ${locationName} 작업을 진행해 주세요.`,
        };
      }

      // F-FOP-07 E1 / R-FOP-04: 첫 QR 전 5분 재계산으로 취소된 예정 작업 대여소에서 스캔 시도 시 차단
      const cancelledMatch = cur.routePlan?.stops.find(
        (s) => s.targetType === loc.type && s.targetId === loc.id && s.status === 'cancelled',
      );
      const hasActiveMatch = cur.routePlan?.stops.some(
        (s) =>
          s.targetType === loc.type &&
          s.targetId === loc.id &&
          isActiveStopStatus(s.status),
      );
      if (cancelledMatch && !hasActiveMatch) {
        const nextStop = getCurrentActiveStop(cur.routePlan);
        return {
          ok: false,
          status: 'cancelled_stop',
          nextStopName: nextStop?.targetName,
          nextStopType: nextStop?.targetType,
          nextStopId: nextStop?.targetId,
          message: `${locationName} 예정 작업은 실시간 재고 변동으로 자동 취소되었습니다.${nextStop ? ` 다음 목적지(${nextStop.targetName})로 이동해 주세요.` : ''}`,
        };
      }

      // 처리 중인 동일 자전거 중복 제출 차단 (새 UUID 발급 방지, 실패 확정 건은 재시도 허용)
      const pendingSameBike = cur.uncertainRequests.find(
        (r) => r.bikeId === bikeId && r.driverId === cur.driverId && r.sessionId === cur.session?.id,
      );
      if (pendingSameBike) {
        return {
          ok: false,
          status: 'blocked',
          message: `자전거 ${bikeId}의 이전 요청(UUID ${pendingSameBike.scanUuid.slice(0, 8)}…)이 아직 처리 중입니다. 새로 스캔하지 말고 상태 재조회로 확인해 주세요.`,
        };
      }

      // Physical constraints check (확정 적재 + 미확정 상차 예약 합산)
      const currentTotal = cur.load.normalBikes.length + cur.load.faultBikes.length;
      const reservedLoads = countPendingLoads(cur);
      if (isLoadingAction(action) && currentTotal + reservedLoads >= MAX_TRUCK_CAPACITY) {
        return {
          ok: false,
          status: 'blocked',
          message:
            reservedLoads > 0
              ? `확정 적재(${currentTotal}대)와 처리 중 상차(${reservedLoads}대)를 합쳐 최대 적재량(${MAX_TRUCK_CAPACITY}대)에 도달했습니다.`
              : `최대 적재량(${MAX_TRUCK_CAPACITY}대)을 초과할 수 없습니다.`,
        };
      }
      if (action === 'normal_deploy' && !cur.load.normalBikes.includes(bikeId)) {
        return { ok: false, status: 'blocked', message: '트럭에 적재된 정상 자전거만 배치할 수 있습니다.' };
      }
      if (action === 'center_unload_fault' && loc.type !== 'center') {
        return { ok: false, status: 'blocked', message: '고장 자전거는 소속 센터에서만 하차할 수 있습니다.' };
      }

      const now = Date.now();
      const recentDuplicate = cur.logs.find(
        (l) => l.bikeId === bikeId && l.action === action && l.status === 'confirmed' && now - l.timestamp < 8000,
      );
      if (recentDuplicate) {
        return { ok: false, status: 'blocked', message: `자전거 ${bikeId}는 방금 동일 작업으로 처리되었습니다.` };
      }

      const scanUuid = createScanUuid();
      const activeStop = cur.routePlan?.stops.find(
        (s) => s.targetType === loc.type && s.targetId === loc.id && isActiveStopStatus(s.status),
      );

      // S1 E3 & F-FOP-11: 응답 불명확 시 성공 표시 금지, '처리 중' 선저장 + 동일 UUID 재확인(30초 주기 자동 확인)
      if (cur.simulateUncertainQr) {
        const req: UncertainQrRequest = {
          id: 'unc-' + now + '-' + scanUuid.slice(0, 4),
          scanUuid,
          driverId: cur.driverId,
          sessionId: cur.session.id,
          stopId: activeStop?.id,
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
          id: 'log-proc-' + now + '-' + scanUuid.slice(0, 4),
          scanUuid,
          bikeId,
          action,
          driverId: cur.driverId,
          locationType: loc.type,
          locationId: loc.id,
          locationName,
          timestamp: now,
          status: 'processing',
          note: '응답 대기 중 (동일 UUID 멱등 재확인 대상)',
        };
        const nextSnapshot: WorkerState = {
          ...cur,
          uncertainRequests: [req, ...cur.uncertainRequests],
          logs: [processingLog, ...cur.logs],
        };
        liveStateRef.current = nextSnapshot;
        setState(nextSnapshot);
        return {
          ok: false,
          status: 'processing',
          request: req,
          message: req.message,
        };
      }

      const result = applyQrConfirmed(cur, bikeId, action, loc.type, loc.id, locationName, now, scanUuid);
      liveStateRef.current = result.next;
      setState(result.next);

      return {
        ok: true,
        status: 'confirmed',
        log: result.log,
        message: `${bikeId} 확정 완료 · 재고와 적재량이 갱신되었어요.`,
      };
    },
    [applyQrConfirmed, center.name, resolveActiveLocation],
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

  // F-FOP-08 A1: 자전거별 현장 미발견 보고 (해당 자전거 회수 전 & 미확정 0건, 메모 5~300자 → rental F-RNT-24 즉시 장기 미회수 반영 완료)
  const reportNotFound = useCallback(
    (stopId: string, bikeId: string, memo: string) => {
      if (state.isOffline) {
        return { ok: false as const, reason: '오프라인 상태에서는 미발견 보고를 전송할 수 없습니다.' };
      }
      if (!state.session?.active || !state.routePlan || !state.driverId) {
        return { ok: false as const, reason: '업무 중 활성 세션에서만 미발견 보고를 올릴 수 있습니다.' };
      }
      if (state.uncertainRequests.some((r) => r.bikeId === bikeId)) {
        return {
          ok: false as const,
          reason: `${bikeId}의 미확정(처리 중) QR 스캔이 남아 있어 미발견 보고를 보류합니다. 스캔 확인 후 다시 시도해 주세요.`,
        };
      }
      const validation = validateNotFoundMemo(memo);
      if (!validation.ok) return { ok: false as const, reason: validation.error };

      const stop = state.routePlan.stops.find((s) => s.id === stopId);
      if (!stop || stop.targetType === 'center') {
        return { ok: false as const, reason: '미발견 보고 대상 방문을 찾을 수 없습니다.' };
      }
      if (state.load.faultBikes.includes(bikeId) || state.load.normalBikes.includes(bikeId)) {
        return {
          ok: false as const,
          reason: `${bikeId}는 이미 회수 스캔이 완료되어 미발견 보고를 올릴 수 없습니다.`,
        };
      }

      const alreadyReported =
        state.bikes.some((b) => b.id === bikeId && b.rentalStatus === 'unrecovered') ||
        state.notFoundReports.some((r) => r.stopId === stop.id && r.bikeId === bikeId);
      if (alreadyReported) {
        return {
          ok: false as const,
          reason: `${bikeId}는 이미 현장 미발견(장기 미회수) 보고가 완료되었습니다.`,
        };
      }

      // 선택한 자전거가 현재 방문의 회수 대상(연결 신고 또는 해당 대여소 고장 자전거)인지 검증
      const validTargets = new Set<string>([
        ...(stop.manualRecovery ? [stop.manualRecovery.bikeId] : []),
        ...(stop.linkedReports ?? []).map((r) => r.bikeId),
        ...state.bikes
          .filter(
            (b) =>
              b.locationType === 'station' &&
              b.locationId === stop.targetId &&
              b.status === 'fault' &&
              b.rentalStatus !== 'unrecovered',
          )
          .map((b) => b.id),
      ]);
      if (!validTargets.has(bikeId)) {
        return {
          ok: false as const,
          reason: `${bikeId}는 현재 방문(${stop.targetName})의 고장·신고 회수 대상이 아닙니다.`,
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
        reportId: linked?.reportId ?? stop.manualRecovery?.linkedReportId,
        driverId: state.driverId,
        memo: validation.value,
        reportedAt: now,
        status: 'long_term_unrecovered',
      };

      setState((prev) => {
        if (!prev.routePlan || !prev.driverId) return prev;
        const targetStop = prev.routePlan.stops.find((s) => s.id === stop.id);
        if (!targetStop) return prev;
        const alreadyInPrev =
          prev.bikes.some((b) => b.id === bikeId && b.rentalStatus === 'unrecovered') ||
          prev.notFoundReports.some((r) => r.stopId === stop.id && r.bikeId === bikeId);
        if (alreadyInPrev) return prev;

        const nextFaultRec = Math.max(0, targetStop.recommended.faultPickup - 1);
        const nextLinked = (targetStop.linkedReports ?? []).filter((r) => r.bikeId !== bikeId);
        const hasRemainingWork =
          nextFaultRec > 0 ||
          targetStop.recommended.normalPickup - targetStop.actual.normalPickup > 0 ||
          targetStop.recommended.normalDeploy - targetStop.actual.normalDeploy > 0;

        const nextBikes = prev.bikes.map((b) =>
          b.id === bikeId ? { ...b, rentalStatus: 'unrecovered' as const } : b,
        );
        const nextStations = prev.stations.map((st) =>
          st.id === targetStop.targetId ? { ...st, faultBikes: Math.max(0, st.faultBikes - 1) } : st,
        );

        const updatedStops = prev.routePlan.stops.map((s) => {
          if (s.id !== stop.id) return s;
          if (!hasRemainingWork) {
            return {
              ...s,
              status: 'cancelled' as const,
              recommended: { ...s.recommended, faultPickup: nextFaultRec },
              linkedReports: nextLinked,
              cancelReason: `자전거별 미발견 보고 완료 (${bikeId})`,
            };
          }
          return {
            ...s,
            recommended: { ...s.recommended, faultPickup: nextFaultRec },
            linkedReports: nextLinked,
          };
        });

        const nextPlan: RoutePlan = {
          ...prev.routePlan,
          version: prev.routePlan.version + 1,
          stops: updatedStops,
        };
        const nextActive = getCurrentActiveStop(nextPlan);
        const next: WorkerState = {
          ...prev,
          bikes: nextBikes,
          stations: nextStations,
          routePlan: nextPlan,
          notFoundReports: [nfReport, ...prev.notFoundReports],
          activeLocation:
            !hasRemainingWork && nextActive
              ? { type: nextActive.targetType, id: nextActive.targetId, source: 'manual' }
              : prev.activeLocation,
          alerts: [
            {
              id: 'alert-nf-' + now,
              type: 'not_found',
              title: `${stop.targetName} 미발견 보고 · 장기 미회수 반영 완료 (${bikeId})`,
              body: `rental(F-RNT-24)에 즉시 장기 미회수로 반영하고 관리자에게 참고 알림을 보냈습니다.${hasRemainingWork ? ' 같은 대여소의 나머지 작업은 계속 진행할 수 있어요.' : ''}`,
              timestamp: now,
              read: false,
              planVersion: nextPlan.version,
            },
            ...prev.alerts,
          ],
        };
        liveStateRef.current = next;
        return next;
      });

      return {
        ok: true as const,
        message: `${bikeId} 미발견 보고가 즉시 장기 미회수로 반영되었습니다. 같은 대여소의 다른 작업은 그대로 계속 진행할 수 있어요.`,
      };
    },
    [
      state.bikes,
      state.driverId,
      state.isOffline,
      state.load.faultBikes,
      state.load.normalBikes,
      state.notFoundReports,
      state.routePlan,
      state.session?.active,
      state.uncertainRequests,
    ],
  );

  const requeryUncertainQr = useCallback(
    (requestId: string) => {
      const cur = liveStateRef.current;
      if (cur.isOffline) {
        return { ok: false, message: '오프라인 상태에서는 재조회할 수 없습니다. 온라인 연결 후 다시 시도해 주세요.' };
      }
      const now = Date.now();
      const settled = settleUncertainInState(
        cur,
        requestId,
        now,
        '동일 UUID 즉시 재조회 확정',
        '재조회 결과 미반영 실패',
      );
      if (settled.next !== cur) {
        liveStateRef.current = settled.next;
        setState(settled.next);
      }
      if (settled.status === 'confirmed') {
        return { ok: true, message: settled.detail };
      }
      if (settled.status === 'already_settled') {
        return { ok: true, message: settled.detail };
      }
      return { ok: false, message: settled.detail };
    },
    [settleUncertainInState],
  );

  // F-FOP-07 & F-FOP-08: 방문 완료 (작업 중 상태 + 미확정 스캔 0건 확인 → 완료 전환 및 재최적화)
  const finishCurrentStop = useCallback(
    (stopId: string, options?: { preserveActiveLocation?: boolean }) => {
      const cur = liveStateRef.current;
      if (cur.uncertainRequests.length > 0) {
        return {
          ok: false as const,
          reason: '미확정(처리 중) QR 스캔이 남아 있어 방문 완료를 보류합니다. 스캔 확정 후 다시 시도해 주세요.',
        };
      }
      if (!cur.driverId || !cur.session?.active || !cur.routePlan) {
        return { ok: false as const, reason: '활성 업무 세션에서만 방문을 완료할 수 있습니다.' };
      }
      const target = cur.routePlan.stops.find((s) => s.id === stopId);
      if (!target) {
        return { ok: false as const, reason: '완료할 방문지를 찾을 수 없습니다.' };
      }
      if (target.status !== 'in_progress') {
        return {
          ok: false as const,
          reason: '최소 1건 이상 QR 스캔을 완료해 작업 중 상태가 된 뒤 방문 완료할 수 있어요. 작업을 하지 않는 경우 건너뛰기 또는 미발견 보고를 이용해 주세요.',
        };
      }
      const acc = driverAccounts.find((d) => d.id === cur.driverId);
      if (!acc) {
        return { ok: false as const, reason: '기사 정보를 확인할 수 없습니다.' };
      }

      const ctr = centerFor(acc.centerId);
      const now = Date.now();
      const nextSkipped = [...cur.skippedStopIds, target.targetId];
      const planWithCompleted: RoutePlan = {
        ...cur.routePlan,
        stops: cur.routePlan.stops.map((s) =>
          s.id === stopId ? { ...s, status: 'completed' as const } : s,
        ),
      };
      const nextPlan = buildServerRoutePlan({
        previousPlan: planWithCompleted,
        center: ctr,
        driverId: acc.id,
        stations: cur.stations,
        bikes: cur.bikes,
        load: cur.load,
        origin: cur.gpsCoordinate ?? cur.lastQrLocation?.coordinate ?? ctr,
        skippedIds: nextSkipped,
        note: `${target.targetName} 방문 완료 · 다음 추천 노선 갱신`,
        now,
      });
      const nextFirst = getCurrentActiveStop(nextPlan);

      // 이전 방문 완료 충돌 해소 시 기사가 선택해 둔 현재 작업 위치(B)를 유지하고 유효성 확인
      const shouldPreserve =
        !!options?.preserveActiveLocation &&
        !!cur.activeLocation &&
        (cur.activeLocation.type !== target.targetType || cur.activeLocation.id !== target.targetId);

      let preservedLocationValid: boolean | undefined;
      let nextActiveLocation = nextFirst
        ? { type: nextFirst.targetType, id: nextFirst.targetId, source: 'manual' as const }
        : cur.activeLocation;

      if (shouldPreserve && cur.activeLocation) {
        const preservedLoc = cur.activeLocation;
        const cancelledAtPreserved = nextPlan.stops.some(
          (s) => s.targetType === preservedLoc.type && s.targetId === preservedLoc.id && s.status === 'cancelled',
        );
        const activeAtPreserved = nextPlan.stops.some(
          (s) => s.targetType === preservedLoc.type && s.targetId === preservedLoc.id && isActiveStopStatus(s.status),
        );
        const exists =
          preservedLoc.type === 'center'
            ? preservedLoc.id === ctr.id
            : cur.stations.some((s) => s.id === preservedLoc.id && s.centerId === ctr.id);
        preservedLocationValid = exists && (!cancelledAtPreserved || activeAtPreserved);
        nextActiveLocation = preservedLoc;
      }

      const nextState: WorkerState = {
        ...cur,
        skippedStopIds: nextSkipped,
        routePlan: nextPlan,
        activeLocation: nextActiveLocation,
        alerts: [
          {
            id: 'alert-finish-' + now,
            type: 'route_changed',
            title: `${target.targetName} 방문을 완료했어요`,
            body: nextFirst
              ? `다음 추천 방문지: ${nextFirst.targetName} (노선 v${nextPlan.version})`
              : '남은 예정 방문지가 없습니다.',
            timestamp: now,
            read: false,
            planVersion: nextPlan.version,
          },
          ...cur.alerts,
        ],
      };
      liveStateRef.current = nextState;
      setState(nextState);
      return {
        ok: true as const,
        preservedLocationValid,
        nextStopName: nextFirst?.targetName,
      };
    },
    [],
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

  const toggleTenantShutdownNotice = useCallback(() => {
    setState((prev) => ({
      ...prev,
      tenantShutdownNotice: prev.tenantShutdownNotice
        ? null
        : {
            scheduledAt: Date.now() + 2 * 3_600_000,
            message: '지자체 운영 종료 예정 시각 전까지 적재 중인 정상 자전거 하차 및 고장 자전거 센터 입고를 완료해 주세요.',
          },
    }));
  }, []);

  // F-FOP-09 & F-FOP-10 Acceptance Test Simulator
  const triggerDynamicEvent = useCallback((kind: DynamicEventKind) => {
    setState((prev) => {
      const now = Date.now();
      const acc = driverAccounts.find((d) => d.id === prev.driverId);
      const ctr = centerFor(acc?.centerId ?? centers[0].id);

      // F-FOP-10: 지자체 운영 종료 정리 (세션 비활성 + 예정 작업 취소 + 미확정 QR 미반영 정산 + 운송 중 적재 유지)
      if (kind === 'tenant_shutdown') {
        const pendingUuids = new Set(prev.uncertainRequests.map((r) => r.scanUuid));
        const settledPendingCount = prev.uncertainRequests.length;
        const next: WorkerState = {
          ...prev,
          session: prev.session ? { ...prev.session, active: false, endedAt: now } : null,
          uncertainRequests: [],
          logs:
            pendingUuids.size > 0
              ? prev.logs.map((l) =>
                  pendingUuids.has(l.scanUuid) && l.status === 'processing'
                    ? { ...l, status: 'failed' as const, note: '지자체 운영 종료로 미확정 요청 미반영 정산' }
                    : l,
                )
              : prev.logs,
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
              body: `진행 중 세션이 종료되고 미완료 예정 작업이 일괄 취소되었습니다.${settledPendingCount > 0 ? ` 미확정 QR ${settledPendingCount}건도 미반영 정산되었습니다.` : ''} 트럭 적재 자전거(${prev.load.normalBikes.length + prev.load.faultBikes.length}대) 상태는 유지됩니다.`,
              timestamp: now,
              read: false,
            },
            ...prev.alerts,
          ],
        };
        liveStateRef.current = next;
        return next;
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
    storageError,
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
    toggleTenantShutdownNotice,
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
