import { distanceMeters } from './map-location';
import type { MapCoordinate } from './map-camera';
import {
  CANDIDATE_THRESHOLD,
  IMMINENT_ARRIVAL_RADIUS_M,
  MAX_TRUCK_CAPACITY,
  ROAD_DETOUR_FACTOR,
  type BikeOperationStatus,
  type BikeRecord,
  type BikeRentalStatus,
  type Center,
  type DriverLoad,
  type LinkedReportSummary,
  type LocationType,
  type RecommendedQuantities,
  type RoutePlan,
  type RouteStop,
  type Station,
  type WorkAction,
} from './types';

export function emptyQuantities(): RecommendedQuantities {
  return {
    normalPickup: 0,
    normalDeploy: 0,
    faultPickup: 0,
    centerUnloadFault: 0,
    centerUnloadNormal: 0,
    centerLoadNormal: 0,
  };
}

export function totalLoad(load: DriverLoad): number {
  return load.normalBikes.length + load.faultBikes.length;
}

export function remainingCapacity(load: DriverLoad): number {
  return Math.max(0, MAX_TRUCK_CAPACITY - totalLoad(load));
}

export function isActiveStopStatus(status: RouteStop['status']): boolean {
  return status === 'pending' || status === 'arrived' || status === 'in_progress';
}

export function getCurrentActiveStop(plan: RoutePlan | null): RouteStop | undefined {
  if (!plan) return undefined;
  return plan.stops.find((s) => s.status === 'in_progress') ?? plan.stops.find((s) => isActiveStopStatus(s.status));
}

export function getInProgressStop(plan: RoutePlan | null): RouteStop | undefined {
  return plan?.stops.find((s) => s.status === 'in_progress');
}

export type StationBalance = 'surplus' | 'shortage' | 'optimal' | 'stale';

/**
 * R-FOP-04 & F-FOP-09:
 * - 예측 누락·오래된 대여소는 '예측 미수신' 표시 후 별도 대체 기준 없이 후보 제외
 * - 최소 3대 이상 부족(현재 <= min - 3) 또는 초과(현재 >= max + 3)만 후보 선정
 * - 예외: 현재 재고 0대(완전 고갈) 또는 수용량 100% 이상(완전 포화)은 3대 미만이어도 1순위 후보 포함
 */
export function evaluateStation(station: Station): {
  status: StationBalance;
  label: string;
  critical: boolean; // 0대 완전 고갈 또는 100% 완전 포화 (1순위)
  surplusMin: number;
  surplusMax: number;
  shortageMin: number;
  shortageMax: number;
} {
  if (station.forecast.missing || station.forecast.stale) {
    return {
      status: 'stale',
      label: '예측 미수신',
      critical: false,
      surplusMin: 0,
      surplusMax: 0,
      shortageMin: 0,
      shortageMax: 0,
    };
  }
  const { normalBikes, faultBikes, capacity, forecast } = station;
  const totalOccupied = normalBikes + faultBikes;

  if (normalBikes === 0 && forecast.min > 0) {
    return {
      status: 'shortage',
      label: '완전 고갈 · 최우선 배치',
      critical: true,
      surplusMin: 0,
      surplusMax: 0,
      shortageMin: Math.max(1, forecast.min),
      shortageMax: Math.max(1, forecast.max),
    };
  }
  if (totalOccupied >= capacity && normalBikes > forecast.max) {
    return {
      status: 'surplus',
      label: '완전 포화 · 최우선 회수',
      critical: true,
      surplusMin: Math.max(1, normalBikes - forecast.max),
      surplusMax: Math.max(1, normalBikes - forecast.min),
      shortageMin: 0,
      shortageMax: 0,
    };
  }
  if (normalBikes >= forecast.max + CANDIDATE_THRESHOLD) {
    return {
      status: 'surplus',
      label: '과잉 · 회수 후보',
      critical: false,
      surplusMin: normalBikes - forecast.max,
      surplusMax: normalBikes - forecast.min,
      shortageMin: 0,
      shortageMax: 0,
    };
  }
  if (normalBikes <= forecast.min - CANDIDATE_THRESHOLD) {
    return {
      status: 'shortage',
      label: '부족 · 배치 후보',
      critical: false,
      surplusMin: 0,
      surplusMax: 0,
      shortageMin: forecast.min - normalBikes,
      shortageMax: forecast.max - normalBikes,
    };
  }
  return {
    status: 'optimal',
    label: '적정 상태',
    critical: false,
    surplusMin: 0,
    surplusMax: 0,
    shortageMin: 0,
    shortageMax: 0,
  };
}

export function isWithinOptimalRange(station: Station): boolean {
  if (station.forecast.missing || station.forecast.stale) return false;
  return station.normalBikes >= station.forecast.min && station.normalBikes <= station.forecast.max;
}

export function formatActionLabel(action: WorkAction): string {
  switch (action) {
    case 'normal_pickup':
      return '정상 회수';
    case 'normal_deploy':
      return '정상 배치';
    case 'initial_dock':
      return '미배치 최초 거치';
    case 'fault_pickup':
      return '고장·신고 회수';
    case 'center_unload_fault':
      return '센터 고장 하차';
    case 'center_unload_normal':
      return '센터 정상 하차';
    case 'center_load_normal':
      return '센터 정상 상차';
    case 'fault_found':
      return '작업 중 고장 발견';
  }
}

export function formatRentalStatus(status: BikeRentalStatus): string {
  switch (status) {
    case 'undeployed':
      return '미배치';
    case 'available':
      return '대기';
    case 'rent_pending':
      return '대여 처리 중';
    case 'renting':
      return '대여 중';
    case 'temp_locked':
      return '임시잠금';
    case 'in_transit':
      return '운송 중';
    case 'in_maintenance':
      return '정비 중';
    case 'unrecovered':
      return '미회수';
  }
}

export function formatOperationStatus(status: BikeOperationStatus): string {
  switch (status) {
    case 'operating':
      return '운영';
    case 'inspection':
      return '점검';
    case 'terminal_check':
      return '단말 확인 필요';
  }
}

export function formatRecommendedSummary(rec: RecommendedQuantities): string {
  const parts: string[] = [];
  if (rec.normalPickup > 0) parts.push(`정상 ${rec.normalPickup}대 회수`);
  if (rec.normalDeploy > 0) parts.push(`정상 ${rec.normalDeploy}대 배치`);
  if (rec.faultPickup > 0) parts.push(`고장·신고 ${rec.faultPickup}대 회수`);
  if (rec.centerUnloadFault > 0) parts.push(`고장 ${rec.centerUnloadFault}대 하차`);
  if (rec.centerUnloadNormal > 0) parts.push(`정상 ${rec.centerUnloadNormal}대 하차`);
  if (rec.centerLoadNormal > 0) parts.push(`정상 ${rec.centerLoadNormal}대 상차`);
  return parts.length ? parts.join(' · ') : '현장 점검 / 탄력 작업';
}

export function formatActualSummary(actual: RecommendedQuantities): string {
  const parts: string[] = [];
  if (actual.normalPickup > 0) parts.push(`정상 회수 ${actual.normalPickup}`);
  if (actual.normalDeploy > 0) parts.push(`정상 배치 ${actual.normalDeploy}`);
  if (actual.faultPickup > 0) parts.push(`고장·신고 회수 ${actual.faultPickup}`);
  if (actual.centerUnloadFault > 0) parts.push(`고장 하차 ${actual.centerUnloadFault}`);
  if (actual.centerUnloadNormal > 0) parts.push(`정상 하차 ${actual.centerUnloadNormal}`);
  if (actual.centerLoadNormal > 0) parts.push(`정상 상차 ${actual.centerLoadNormal}`);
  return parts.length ? parts.join(' · ') : '처리 내역 없음';
}

export function totalRecommendedCount(rec: RecommendedQuantities): number {
  return (
    rec.normalPickup +
    rec.normalDeploy +
    rec.faultPickup +
    rec.centerUnloadFault +
    rec.centerUnloadNormal +
    rec.centerLoadNormal
  );
}

export function normalizeBikeCode(raw: string): string {
  const cleaned = raw.trim().toUpperCase().replace(/^MODUTA:/i, '').replace(/^BIKE:/i, '');
  if (/^\d{4}$/.test(cleaned)) return 'MDT-' + cleaned;
  return cleaned;
}

export type QrInferenceResult =
  | { kind: 'ready'; action: WorkAction; reason: string; warning?: string }
  | { kind: 'confirm'; choices: { action: WorkAction; label: string; description: string }[]; reason: string }
  | { kind: 'blocked'; reason: string };

/**
 * S1, F-FOP-07, F-FOP-08:
 * Determines work type from bike tenant, rentalStatus, operationStatus, current location, and driver load.
 * - Enforces 0..15 truck capacity, normal-only deploy, fault center-only unload
 * - Blocks cross-tenant bikes and renting/temp_locked/in_maintenance bikes
 * - Supports 미배치 최초 거치 (undeployed -> available)
 */
export function inferQrAction({
  bike,
  locationType,
  locationId,
  load,
  station,
  center,
}: {
  bike: BikeRecord;
  locationType: LocationType;
  locationId: string;
  load: DriverLoad;
  station?: Station;
  center: Center;
}): QrInferenceResult {
  if (bike.tenantId !== center.tenantId) {
    return {
      kind: 'blocked',
      reason: `타 지자체 소속 자전거(${bike.id})는 스캔할 수 없습니다.`,
    };
  }

  if (
    bike.rentalStatus === 'renting' ||
    bike.rentalStatus === 'rent_pending' ||
    bike.rentalStatus === 'temp_locked' ||
    bike.rentalStatus === 'in_maintenance'
  ) {
    return {
      kind: 'blocked',
      reason: `${bike.id}는 현재 '${formatRentalStatus(bike.rentalStatus)}' 상태여서 현장 QR 작업을 진행할 수 없습니다.`,
    };
  }

  const onTruckNormal = load.normalBikes.includes(bike.id);
  const onTruckFault = load.faultBikes.includes(bike.id);
  const freeSlots = remainingCapacity(load);

  if (locationType === 'center') {
    if (onTruckFault) {
      return {
        kind: 'ready',
        action: 'center_unload_fault',
        reason: `${center.name} 정비 구역에 적재된 고장 자전거를 입고 하차합니다 (운송 중 → 정비 중).`,
      };
    }
    if (onTruckNormal) {
      return {
        kind: 'ready',
        action: 'center_unload_normal',
        reason: `${center.name}에 적재된 정상 자전거를 하차합니다 (운송 중 → 미배치).`,
      };
    }
    if (bike.status === 'fault' || bike.operationStatus === 'inspection') {
      return {
        kind: 'blocked',
        reason: '점검(고장) 상태 자전거는 센터에서 다시 상차할 수 없습니다.',
      };
    }
    if (freeSlots <= 0) {
      return {
        kind: 'blocked',
        reason: `최대 적재량(${MAX_TRUCK_CAPACITY}대)에 도달해 추가로 상차할 수 없습니다.`,
      };
    }
    if (bike.locationType === 'center' && bike.locationId !== locationId) {
      return {
        kind: 'blocked',
        reason: `${bike.id}는 다른 센터에 보관 중이어서 ${center.name}에서 상차할 수 없습니다.`,
      };
    }
    if (bike.rentalStatus !== 'undeployed' || bike.locationType !== 'center') {
      return {
        kind: 'confirm',
        reason: '이 자전거의 현재 상태가 센터 보관(미배치)과 다릅니다. 센터 정상 상차로 처리할까요?',
        choices: [
          {
            action: 'center_load_normal',
            label: '센터 정상 상차 확정',
            description: '미배치 정상 자전거를 트럭에 상차합니다 (미배치 → 운송 중).',
          },
        ],
      };
    }
    return {
      kind: 'ready',
      action: 'center_load_normal',
      reason: `${center.name} 보관 미배치 정상 자전거를 트럭에 상차합니다 (미배치 → 운송 중).`,
    };
  }

  // Regular station
  if (!station) {
    return { kind: 'blocked', reason: '작업할 대여소를 먼저 선택해 주세요.' };
  }

  if (onTruckFault) {
    return {
      kind: 'blocked',
      reason: '고장 자전거는 일반 대여소에 배치할 수 없습니다. 소속 센터에서만 하차해 주세요.',
    };
  }

  if (onTruckNormal) {
    if (station.normalBikes + station.faultBikes >= station.capacity) {
      return {
        kind: 'blocked',
        reason: `${station.name} 수용량(${station.capacity}대)이 가득 차서 배치할 수 없습니다.`,
      };
    }
    const evalInfo = evaluateStation(station);
    return {
      kind: 'ready',
      action: 'normal_deploy',
      reason: `트럭의 정상 자전거를 ${station.name}에 배치합니다 (운송 중 → 대기).`,
      warning:
        evalInfo.status === 'surplus'
          ? '이 대여소는 현재 과잉 상태입니다. 권장 작업은 아니지만 물리적 여유가 있어 배치 가능합니다.'
          : undefined,
    };
  }

  // F-FOP-07 A1: 미배치 정상 자전거 최초 거치 (미배치 → 대기, 적재량 변동 없음)
  if (bike.rentalStatus === 'undeployed' && bike.status === 'normal' && bike.operationStatus === 'operating') {
    if (station.normalBikes + station.faultBikes >= station.capacity) {
      return {
        kind: 'blocked',
        reason: `${station.name} 수용량(${station.capacity}대)이 가득 차서 최초 거치할 수 없습니다.`,
      };
    }
    return {
      kind: 'ready',
      action: 'initial_dock',
      reason: `신규·정비 완료(미배치) 정상 자전거를 ${station.name}에 최초 거치합니다 (미배치 → 대기).`,
    };
  }

  // Not on truck -> pickup / recover candidate
  if (freeSlots <= 0) {
    return {
      kind: 'blocked',
      reason: `최대 적재량(${MAX_TRUCK_CAPACITY}대)에 도달했습니다. 먼저 배치 또는 센터 하차를 진행해 주세요.`,
    };
  }

  const mismatchStation = bike.locationType !== 'station' || bike.locationId !== station.id;
  const isFaultOrReportTarget =
    bike.status === 'fault' || bike.operationStatus === 'inspection' || Boolean(bike.linkedReportId);

  if (isFaultOrReportTarget) {
    if (mismatchStation) {
      return {
        kind: 'confirm',
        reason: `자전거 ${bike.id}의 등록 위치가 현재 대여소(${station.name})와 다릅니다. 현장 고장·신고 회수로 확정할까요?`,
        choices: [
          {
            action: 'fault_pickup',
            label: '고장·신고 자전거 회수 확정',
            description: `${bike.reportSummary ?? bike.faultType ?? '점검 필요'} 대상으로 트럭에 적재합니다.`,
          },
        ],
      };
    }
    return {
      kind: 'ready',
      action: 'fault_pickup',
      reason: `${station.name} 고장·신고 대상 자전거(${bike.reportSummary ?? bike.faultType ?? '점검'})를 회수합니다.`,
    };
  }

  if (mismatchStation) {
    return {
      kind: 'confirm',
      reason: `자전거 ${bike.id}의 등록 위치가 현재 대여소와 다릅니다. 작업 종류를 확인해 주세요.`,
      choices: [
        {
          action: 'normal_pickup',
          label: '정상 자전거 회수',
          description: `${station.name}에서 정상 자전거를 트럭에 싣습니다.`,
        },
        {
          action: 'fault_pickup',
          label: '현장 고장 판정 후 회수',
          description: '현장 확인 결과 고장 상태라면 고장 적재로 회수합니다.',
        },
      ],
    };
  }

  const evalInfo = evaluateStation(station);
  return {
    kind: 'ready',
    action: 'normal_pickup',
    reason: `${station.name}의 정상 자전거를 트럭에 회수합니다 (대기 → 운송 중).`,
    warning:
      evalInfo.status === 'shortage'
        ? '이 대여소는 현재 부족 상태입니다. 필요 시에만 회수해 주세요.'
        : undefined,
  };
}

function collectLinkedReports(bikes: BikeRecord[], stationId: string): LinkedReportSummary[] {
  return bikes
    .filter((b) => b.locationType === 'station' && b.locationId === stationId && b.linkedReportId)
    .map((b) => ({
      reportId: b.linkedReportId!,
      bikeId: b.id,
      category: b.reportCategory ?? 'fault',
      summary: b.reportSummary ?? b.faultType ?? '고장 신고 회수',
    }));
}

/**
 * Simulated backend F-FOP-09 (5분 주기 재고·신고 비교 + 센터별 OR-Tools 노선 배정):
 * - 최소 3대 임계치 + 0대 완전 고갈 / 100% 완전 포화 1순위 예외
 * - 도로 보정 계수 1.3 반영 거리 계산 (내비게이션 제외)
 * - 작업 중 방문지 고정 보호 + 반경 500m 도착 임박 유효 방문지 단순 교체 보호
 * - min~max 안으로 들어온 이동 중 목적지 즉시 취소 (cancelled 기록 유지)
 * - 선택적 소속 센터 하차 노드 (고장 적재 1대 이상 시 여유/동선 판단)
 */
export function buildServerRoutePlan({
  previousPlan,
  center,
  driverId,
  stations,
  bikes = [],
  load,
  origin,
  skippedIds = [],
  includeCenterReturn = false,
  note,
  now = Date.now(),
}: {
  previousPlan: RoutePlan | null;
  center: Center;
  driverId: string;
  stations: Station[];
  bikes?: BikeRecord[];
  load: DriverLoad;
  origin: MapCoordinate;
  skippedIds?: string[];
  includeCenterReturn?: boolean;
  note?: string;
  now?: number;
}): RoutePlan {
  const version = (previousPlan?.version ?? 0) + 1;
  const centerStations = stations.filter((s) => s.centerId === center.id);
  const skipSet = new Set(skippedIds);

  // Preserve terminal history stops (completed / skipped / cancelled) for clear driver visibility
  const terminalStops = (previousPlan?.stops ?? []).filter(
    (s) => s.status === 'completed' || s.status === 'skipped' || s.status === 'cancelled',
  );
  const protectedInProgress = previousPlan?.stops.find((s) => s.status === 'in_progress');

  // Check if previous 1st pending/arrived stop is within 500m imminent arrival AND still needed
  const prevFirstUpcoming = !protectedInProgress
    ? previousPlan?.stops.find((s) => s.status === 'pending' || s.status === 'arrived')
    : undefined;
  let protectedImminent: RouteStop | undefined;
  const newlyCancelled: RouteStop[] = [];

  if (prevFirstUpcoming && prevFirstUpcoming.targetType === 'station' && !skipSet.has(prevFirstUpcoming.targetId)) {
    const st = centerStations.find((s) => s.id === prevFirstUpcoming.targetId);
    if (st) {
      const hasWorkNeeded = !isWithinOptimalRange(st) || st.faultBikes > 0;
      if (!hasWorkNeeded) {
        // R-FOP-04: 이동 중 목적지가 적정 범위 안으로 진입해 작업 불필요 → 즉시 취소
        newlyCancelled.push({
          ...prevFirstUpcoming,
          status: 'cancelled',
          cancelReason: '실시간 재고 변동으로 적정 범위 진입 · 예정 작업 자동 취소',
        });
      } else {
        const dist = distanceMeters(origin, st);
        if (dist <= IMMINENT_ARRIVAL_RADIUS_M) {
          protectedImminent = { ...prevFirstUpcoming, isImminentArrival: true };
        }
      }
    }
  }

  let simNormal = load.normalBikes.length;
  let simFault = load.faultBikes.length;
  let cursor: MapCoordinate = origin;
  const activeStops: RouteStop[] = [];
  const usedIds = new Set<string>([
    ...terminalStops.filter((s) => s.status === 'completed').map((s) => s.targetId),
    ...newlyCancelled.map((s) => s.targetId),
  ]);

  const estimateMove = (target: MapCoordinate) => {
    const rawKm = (distanceMeters(cursor, target) / 1000) * ROAD_DETOUR_FACTOR;
    const km = Math.max(0.4, Math.round(rawKm * 10) / 10);
    const etaMinutes = Math.max(4, Math.round(km * 4.2 + 3));
    return { km, etaMinutes };
  };

  if (protectedInProgress) {
    activeStops.push({ ...protectedInProgress, order: 1 });
    usedIds.add(protectedInProgress.targetId);
    const remNormalPickup = Math.max(0, protectedInProgress.recommended.normalPickup - protectedInProgress.actual.normalPickup);
    const remNormalDeploy = Math.max(0, protectedInProgress.recommended.normalDeploy - protectedInProgress.actual.normalDeploy);
    const remFaultPickup = Math.max(0, protectedInProgress.recommended.faultPickup - protectedInProgress.actual.faultPickup);
    const remUnloadFault = Math.max(0, protectedInProgress.recommended.centerUnloadFault - protectedInProgress.actual.centerUnloadFault);
    simNormal = Math.max(0, Math.min(MAX_TRUCK_CAPACITY, simNormal + remNormalPickup - remNormalDeploy));
    simFault = Math.max(0, Math.min(MAX_TRUCK_CAPACITY - simNormal, simFault + remFaultPickup - remUnloadFault));
    const loc =
      protectedInProgress.targetType === 'center'
        ? center
        : centerStations.find((s) => s.id === protectedInProgress.targetId);
    if (loc) cursor = loc;
  } else if (protectedImminent) {
    // 500m 이내 도착 임박 보호 — 방문 ID·순서는 유지하되 현재 재고·고장 신고·적재 여유로 권장 수량 재계산
    const st = centerStations.find((s) => s.id === protectedImminent.targetId);
    if (st) {
      const evalInfo = evaluateStation(st);
      const rec = emptyQuantities();
      const freeBefore = Math.max(0, MAX_TRUCK_CAPACITY - simNormal - simFault);

      if (evalInfo.status === 'shortage' && simNormal > 0) {
        const spaceAtStation = Math.max(0, st.capacity - st.normalBikes - st.faultBikes);
        rec.normalDeploy = Math.min(simNormal, spaceAtStation, Math.max(2, evalInfo.shortageMin));
      }

      const freeAfterNormal = Math.max(0, MAX_TRUCK_CAPACITY - (simNormal - rec.normalDeploy) - simFault);
      rec.faultPickup = Math.min(st.faultBikes, freeAfterNormal);

      if (evalInfo.status === 'surplus') {
        const freeForNormalPickup = Math.max(0, freeBefore - rec.faultPickup);
        rec.normalPickup = Math.min(
          st.normalBikes,
          freeForNormalPickup,
          Math.max(3, Math.min(10 - simNormal, Math.max(evalInfo.surplusMin, 8))),
        );
      }

      const { km, etaMinutes } = estimateMove(st);
      activeStops.push({
        ...protectedImminent,
        order: 1,
        recommended: rec,
        etaMinutes,
        distanceKm: km,
        isImminentArrival: true,
        urgent: evalInfo.critical || rec.faultPickup > 0 || st.normalBikes <= 3,
        linkedReports: collectLinkedReports(bikes, st.id),
      });
      usedIds.add(st.id);

      const remNormalPickup = Math.max(0, rec.normalPickup - protectedImminent.actual.normalPickup);
      const remNormalDeploy = Math.max(0, rec.normalDeploy - protectedImminent.actual.normalDeploy);
      const remFaultPickup = Math.max(0, rec.faultPickup - protectedImminent.actual.faultPickup);
      simNormal = Math.max(0, Math.min(MAX_TRUCK_CAPACITY, simNormal + remNormalPickup - remNormalDeploy));
      simFault = Math.max(0, Math.min(MAX_TRUCK_CAPACITY - simNormal, simFault + remFaultPickup));
      cursor = st;
    }
  }

  // Priority pools per F-FOP-09: ① 0대 고갈 / 100% 포화 → ② 고장·신고 회수 → ③ 3대 이상 부족/초과
  const surplusPool = centerStations
    .filter((s) => !skipSet.has(s.id) && !usedIds.has(s.id) && evaluateStation(s).status === 'surplus')
    .sort((a, b) => {
      const critDiff = Number(evaluateStation(b).critical) - Number(evaluateStation(a).critical);
      if (critDiff !== 0) return critDiff;
      return b.normalBikes - b.forecast.max - (a.normalBikes - a.forecast.max);
    });

  const shortagePool = centerStations
    .filter((s) => !skipSet.has(s.id) && !usedIds.has(s.id) && evaluateStation(s).status === 'shortage')
    .sort((a, b) => {
      const critDiff = Number(evaluateStation(b).critical) - Number(evaluateStation(a).critical);
      if (critDiff !== 0) return critDiff;
      const scoreA = a.forecast.min - a.normalBikes + a.faultBikes * 3;
      const scoreB = b.forecast.min - b.normalBikes + b.faultBikes * 3;
      return scoreB - scoreA;
    });

  const faultOnlyPool = centerStations
    .filter(
      (s) =>
        !skipSet.has(s.id) &&
        !usedIds.has(s.id) &&
        s.faultBikes > 0 &&
        evaluateStation(s).status !== 'surplus' &&
        evaluateStation(s).status !== 'shortage',
    )
    .sort((a, b) => b.faultBikes - a.faultBikes);

  // Step 1: Surplus pickup (+ combined fault recovery within shared truck capacity)
  const freeStart = Math.max(0, MAX_TRUCK_CAPACITY - simNormal - simFault);
  if (simNormal < 6 && freeStart >= 3 && surplusPool.length > 0 && activeStops.length < 3) {
    const st = surplusPool.shift()!;
    const evalInfo = evaluateStation(st);
    const faultQty = Math.min(st.faultBikes, freeStart);
    const freeForNormal = Math.max(0, freeStart - faultQty);
    const targetPickup = Math.min(
      st.normalBikes,
      freeForNormal,
      Math.max(3, Math.min(10 - simNormal, Math.max(evalInfo.surplusMin, 8))),
    );
    if (targetPickup > 0 || faultQty > 0) {
      const rec = emptyQuantities();
      rec.normalPickup = targetPickup;
      rec.faultPickup = faultQty;
      const { km, etaMinutes } = estimateMove(st);
      activeStops.push({
        id: `stop-v${version}-${st.id}`,
        order: activeStops.length + 1,
        targetType: 'station',
        targetId: st.id,
        targetName: st.name,
        address: st.address,
        status: 'pending',
        recommended: rec,
        actual: emptyQuantities(),
        etaMinutes,
        distanceKm: km,
        urgent: evalInfo.critical || faultQty > 0,
        linkedReports: collectLinkedReports(bikes, st.id),
        reason:
          faultQty > 0
            ? `정상 ${st.normalBikes}대 과잉 회수 및 고장·신고 ${st.faultBikes}대 동시 회수`
            : `정상 ${st.normalBikes}대 (적정 ${st.forecast.min}~${st.forecast.max}대) ${evalInfo.critical ? '완전 포화 ' : ''}과잉 회수`,
      });
      usedIds.add(st.id);
      simNormal += targetPickup;
      simFault += faultQty;
      cursor = st;
    }
  }

  // Step 2: Shortage deploy (+ combined fault/report recovery)
  for (const st of shortagePool) {
    if (activeStops.length >= 3) break;
    if (simNormal <= 0 && st.faultBikes <= 0) continue;
    const evalInfo = evaluateStation(st);
    const spaceAtStation = Math.max(0, st.capacity - st.normalBikes - st.faultBikes);
    const desiredDeploy = Math.min(
      simNormal,
      spaceAtStation,
      Math.max(2, Math.min(evalInfo.shortageMin, Math.max(2, simNormal - (shortagePool.length > 1 ? 2 : 0)))),
    );
    const deployQty = Math.min(simNormal, spaceAtStation, desiredDeploy);
    simNormal -= deployQty;

    const freeAfterDeploy = MAX_TRUCK_CAPACITY - simNormal - simFault;
    const faultQty = Math.min(st.faultBikes, freeAfterDeploy);
    simFault += faultQty;

    if (deployQty === 0 && faultQty === 0) continue;

    const rec = emptyQuantities();
    rec.normalDeploy = deployQty;
    rec.faultPickup = faultQty;
    const { km, etaMinutes } = estimateMove(st);
    activeStops.push({
      id: `stop-v${version}-${st.id}`,
      order: activeStops.length + 1,
      targetType: 'station',
      targetId: st.id,
      targetName: st.name,
      address: st.address,
      status: 'pending',
      recommended: rec,
      actual: emptyQuantities(),
      etaMinutes,
      distanceKm: km,
      urgent: evalInfo.critical || faultQty > 0 || st.normalBikes <= 3,
      linkedReports: collectLinkedReports(bikes, st.id),
      reason:
        faultQty > 0
          ? `정상 부족(${st.normalBikes}대) 배치 및 고장·신고 ${st.faultBikes}대 동시 회수`
          : `정상 ${st.normalBikes}대 (적정 ${st.forecast.min}~${st.forecast.max}대) ${evalInfo.critical ? '완전 고갈 ' : ''}부족 배치`,
    });
    usedIds.add(st.id);
    cursor = st;
  }

  // Step 3: Remaining fault/report recovery stations
  for (const st of faultOnlyPool) {
    if (activeStops.length >= 3) break;
    const free = MAX_TRUCK_CAPACITY - simNormal - simFault;
    if (free <= 0) break;
    const faultQty = Math.min(st.faultBikes, free);
    if (faultQty <= 0) continue;
    const rec = emptyQuantities();
    rec.faultPickup = faultQty;
    const { km, etaMinutes } = estimateMove(st);
    activeStops.push({
      id: `stop-v${version}-${st.id}`,
      order: activeStops.length + 1,
      targetType: 'station',
      targetId: st.id,
      targetName: st.name,
      address: st.address,
      status: 'pending',
      recommended: rec,
      actual: emptyQuantities(),
      etaMinutes,
      distanceKm: km,
      urgent: true,
      linkedReports: collectLinkedReports(bikes, st.id),
      reason: `대여소 거치 고장·신고 자전거 ${st.faultBikes}대 우선 회수`,
    });
    usedIds.add(st.id);
    simFault += faultQty;
    cursor = st;
  }

  // Step 4: Optional 소속 센터 하차 노드 (활성 센터 방문만 중복 방지, 완료 이력은 새 복귀 요청을 차단하지 않음)
  const hasActiveCenterStop = activeStops.some((s) => s.targetType === 'center');
  const shouldIncludeCenter =
    !hasActiveCenterStop &&
    (includeCenterReturn || simFault >= 3 || (simFault > 0 && activeStops.length < 4));
  if (shouldIncludeCenter) {
    const rec = emptyQuantities();
    rec.centerUnloadFault = simFault;
    if (includeCenterReturn && simFault === 0 && simNormal > 0) {
      rec.centerUnloadNormal = simNormal;
    }
    const { km, etaMinutes } = estimateMove(center);
    activeStops.push({
      id: `stop-v${version}-${center.id}-${terminalStops.length}`,
      order: activeStops.length + 1,
      targetType: 'center',
      targetId: center.id,
      targetName: center.name,
      address: center.address,
      status: 'pending',
      recommended: rec,
      actual: emptyQuantities(),
      etaMinutes,
      distanceKm: km,
      reason:
        simFault > 0
          ? `회수 고장 자전거 ${simFault}대 센터 입고 하차 (고장 자전거 센터 전용)`
          : '소속 센터 복귀 및 적재 정비',
    });
  }

  const stops = [
    ...terminalStops,
    ...newlyCancelled,
    ...activeStops.map((stop, idx) => ({ ...stop, order: idx + 1 })),
  ];

  const unassignedCount = centerStations.filter(
    (s) =>
      !usedIds.has(s.id) &&
      (evaluateStation(s).status === 'surplus' || evaluateStation(s).status === 'shortage' || s.faultBikes > 0),
  ).length;

  return {
    version,
    centerId: center.id,
    driverId,
    generatedAt: now,
    stops,
    unassignedCount,
    summaryNote: note ?? `${center.name} 5분 실시간 재고·AI 예측 기반 추천 노선 (v${version})`,
  };
}

export function incrementStopActual(stop: RouteStop, action: WorkAction): RouteStop {
  const actual = { ...stop.actual };
  switch (action) {
    case 'normal_pickup':
      actual.normalPickup += 1;
      break;
    case 'normal_deploy':
    case 'initial_dock':
      actual.normalDeploy += 1;
      break;
    case 'fault_pickup':
      actual.faultPickup += 1;
      break;
    case 'center_unload_fault':
      actual.centerUnloadFault += 1;
      break;
    case 'center_unload_normal':
      actual.centerUnloadNormal += 1;
      break;
    case 'center_load_normal':
      actual.centerLoadNormal += 1;
      break;
    case 'fault_found':
      break;
  }
  return { ...stop, status: 'in_progress', actual };
}
