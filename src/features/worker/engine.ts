import { distanceMeters } from './map-location';
import type { MapCoordinate } from './map-camera';
import {
  MAX_TRUCK_CAPACITY,
  type BikeRecord,
  type Center,
  type DriverLoad,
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

export type StationBalance = 'surplus' | 'shortage' | 'optimal' | 'stale';

export function evaluateStation(station: Station): {
  status: StationBalance;
  label: string;
  surplusMin: number;
  surplusMax: number;
  shortageMin: number;
  shortageMax: number;
} {
  if (station.forecast.missing || station.forecast.stale) {
    return { status: 'stale', label: 'AI 예측 지연', surplusMin: 0, surplusMax: 0, shortageMin: 0, shortageMax: 0 };
  }
  const { normalBikes, forecast } = station;
  if (normalBikes > forecast.max) {
    return {
      status: 'surplus',
      label: '과잉 · 회수 후보',
      surplusMin: normalBikes - forecast.max,
      surplusMax: normalBikes - forecast.min,
      shortageMin: 0,
      shortageMax: 0,
    };
  }
  if (normalBikes < forecast.min) {
    return {
      status: 'shortage',
      label: '부족 · 배치 후보',
      surplusMin: 0,
      surplusMax: 0,
      shortageMin: forecast.min - normalBikes,
      shortageMax: forecast.max - normalBikes,
    };
  }
  return {
    status: 'optimal',
    label: '적정 상태',
    surplusMin: 0,
    surplusMax: 0,
    shortageMin: 0,
    shortageMax: 0,
  };
}

export function formatActionLabel(action: WorkAction): string {
  switch (action) {
    case 'normal_pickup':
      return '정상 회수';
    case 'normal_deploy':
      return '정상 배치';
    case 'fault_pickup':
      return '고장 회수';
    case 'center_unload_fault':
      return '센터 고장 하차';
    case 'center_unload_normal':
      return '센터 정상 하차';
    case 'center_load_normal':
      return '센터 정상 상차';
  }
}

export function formatRecommendedSummary(rec: RecommendedQuantities): string {
  const parts: string[] = [];
  if (rec.normalPickup > 0) parts.push(`정상 ${rec.normalPickup}대 회수`);
  if (rec.normalDeploy > 0) parts.push(`정상 ${rec.normalDeploy}대 배치`);
  if (rec.faultPickup > 0) parts.push(`고장 ${rec.faultPickup}대 회수`);
  if (rec.centerUnloadFault > 0) parts.push(`고장 ${rec.centerUnloadFault}대 하차`);
  if (rec.centerUnloadNormal > 0) parts.push(`정상 ${rec.centerUnloadNormal}대 하차`);
  if (rec.centerLoadNormal > 0) parts.push(`정상 ${rec.centerLoadNormal}대 상차`);
  return parts.length ? parts.join(' · ') : '현장 점검 / 탄력 작업';
}

export function formatActualSummary(actual: RecommendedQuantities): string {
  const parts: string[] = [];
  if (actual.normalPickup > 0) parts.push(`정상 회수 ${actual.normalPickup}`);
  if (actual.normalDeploy > 0) parts.push(`정상 배치 ${actual.normalDeploy}`);
  if (actual.faultPickup > 0) parts.push(`고장 회수 ${actual.faultPickup}`);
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
 * PDF Section 9 & 20:
 * Determines work type from bike state, current location (station/center), and driver load.
 * Enforces physical constraints (0..15 capacity, normal-only deploy, fault unload at center only).
 * Asks for confirmation when ambiguous or potential mismatch.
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
  const onTruckNormal = load.normalBikes.includes(bike.id);
  const onTruckFault = load.faultBikes.includes(bike.id);
  const freeSlots = remainingCapacity(load);

  if (locationType === 'center') {
    if (onTruckFault) {
      return {
        kind: 'ready',
        action: 'center_unload_fault',
        reason: `${center.name} 정비 구역에 적재된 고장 자전거를 하차합니다.`,
      };
    }
    if (onTruckNormal) {
      return {
        kind: 'ready',
        action: 'center_unload_normal',
        reason: `${center.name}에 적재된 정상 자전거를 하차합니다.`,
      };
    }
    if (bike.status === 'fault') {
      return {
        kind: 'blocked',
        reason: '고장 자전거는 센터에서 다시 상차할 수 없습니다. 정비 대기 상태입니다.',
      };
    }
    if (freeSlots <= 0) {
      return {
        kind: 'blocked',
        reason: `최대 적재량(${MAX_TRUCK_CAPACITY}대)에 도달해 추가로 상차할 수 없습니다.`,
      };
    }
    if (bike.locationType !== 'center') {
      return {
        kind: 'confirm',
        reason: '이 자전거의 최근 위치가 센터와 다릅니다. 센터 정상 상차로 처리할까요?',
        choices: [
          {
            action: 'center_load_normal',
            label: '센터 정상 상차 확정',
            description: '현재 센터에 있는 정상 자전거를 트럭에 싣습니다.',
          },
        ],
      };
    }
    return {
      kind: 'ready',
      action: 'center_load_normal',
      reason: `${center.name} 보관 정상 자전거를 트럭에 상차합니다.`,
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
      reason: `트럭의 정상 자전거를 ${station.name}에 배치합니다.`,
      warning:
        evalInfo.status === 'surplus'
          ? '이 대여소는 현재 과잉 상태입니다. 권장 작업은 아니지만 물리적 여유가 있어 배치 가능합니다.'
          : undefined,
    };
  }

  // Not on truck -> pickup candidate
  if (freeSlots <= 0) {
    return {
      kind: 'blocked',
      reason: `최대 적재량(${MAX_TRUCK_CAPACITY}대)에 도달했습니다. 먼저 배치 또는 센터 하차를 진행해 주세요.`,
    };
  }

  const mismatchStation = bike.locationType !== 'station' || bike.locationId !== station.id;

  if (bike.status === 'fault') {
    if (mismatchStation) {
      return {
        kind: 'confirm',
        reason: `자전거 ${bike.id}의 등록 위치가 현재 대여소(${station.name})와 다릅니다. 현장 고장 회수로 확정할까요?`,
        choices: [
          {
            action: 'fault_pickup',
            label: '고장 자전거 회수 확정',
            description: `고장 상태(${bike.faultType ?? '점검 필요'})로 트럭에 적재합니다.`,
          },
        ],
      };
    }
    return {
      kind: 'ready',
      action: 'fault_pickup',
      reason: `${station.name} 고장 자전거(${bike.faultType ?? '고장 신고'})를 회수합니다.`,
    };
  }

  // Normal bike not on truck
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
    reason: `${station.name}의 정상 자전거를 트럭에 회수합니다.`,
    warning:
      evalInfo.status === 'shortage'
        ? '이 대여소는 현재 부족 상태입니다. 필요 시에만 회수해 주세요.'
        : undefined,
  };
}

/**
 * Simulated backend OR-Tools + quantity allocator (PDF Pages 4, 5, 6).
 * Generates next 2~4 recommended stops while:
 * - Protecting any in_progress stop
 * - Excluding skipped station IDs
 * - Respecting 0..15 truck capacity, normal-only deploy, fault center return
 */
export function buildServerRoutePlan({
  previousPlan,
  center,
  driverId,
  stations,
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

  // Preserve completed stops at top of bus route diagram & protect currently in_progress stop
  const completedStops = (previousPlan?.stops ?? []).filter((s) => s.status === 'completed');
  const protectedStop = previousPlan?.stops.find((s) => s.status === 'in_progress');

  let simNormal = load.normalBikes.length;
  let simFault = load.faultBikes.length;
  let cursor: MapCoordinate = origin;
  const activeStops: RouteStop[] = [];
  const usedIds = new Set<string>(completedStops.map((s) => s.targetId));

  if (protectedStop) {
    activeStops.push({ ...protectedStop, order: 1 });
    usedIds.add(protectedStop.targetId);
    const remNormalPickup = Math.max(0, protectedStop.recommended.normalPickup - protectedStop.actual.normalPickup);
    const remNormalDeploy = Math.max(0, protectedStop.recommended.normalDeploy - protectedStop.actual.normalDeploy);
    const remFaultPickup = Math.max(0, protectedStop.recommended.faultPickup - protectedStop.actual.faultPickup);
    const remUnloadFault = Math.max(0, protectedStop.recommended.centerUnloadFault - protectedStop.actual.centerUnloadFault);
    simNormal = Math.max(0, Math.min(MAX_TRUCK_CAPACITY, simNormal + remNormalPickup - remNormalDeploy));
    simFault = Math.max(0, Math.min(MAX_TRUCK_CAPACITY - simNormal, simFault + remFaultPickup - remUnloadFault));
    const loc =
      protectedStop.targetType === 'center'
        ? center
        : centerStations.find((s) => s.id === protectedStop.targetId);
    if (loc) cursor = loc;
  }

  const estimateMove = (target: MapCoordinate) => {
    const km = Math.max(0.4, Math.round((distanceMeters(cursor, target) / 1000) * 10) / 10);
    const etaMinutes = Math.max(4, Math.round(km * 4.5 + 3));
    return { km, etaMinutes };
  };

  // Candidate pools (excluding AI-stale/missing from automatic normal rebalancing per Page 4)
  const surplusPool = centerStations
    .filter((s) => !skipSet.has(s.id) && !usedIds.has(s.id) && evaluateStation(s).status === 'surplus')
    .sort((a, b) => b.normalBikes - b.forecast.max - (a.normalBikes - a.forecast.max));

  const shortagePool = centerStations
    .filter((s) => !skipSet.has(s.id) && !usedIds.has(s.id) && evaluateStation(s).status === 'shortage')
    .sort((a, b) => {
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

  // Step 1: If truck has low normal bikes and there is a surplus station, pick up first
  const freeStart = MAX_TRUCK_CAPACITY - simNormal - simFault;
  if (simNormal < 6 && freeStart >= 3 && surplusPool.length > 0 && activeStops.length < 3) {
    const st = surplusPool.shift()!;
    const evalInfo = evaluateStation(st);
    const targetPickup = Math.min(
      freeStart,
      Math.max(4, Math.min(10 - simNormal, Math.max(evalInfo.surplusMin, 8))),
    );
    if (targetPickup > 0) {
      const rec = emptyQuantities();
      rec.normalPickup = targetPickup;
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
        reason: `정상 ${st.normalBikes}대 (적정 ${st.forecast.min}~${st.forecast.max}대) 과잉 회수`,
      });
      usedIds.add(st.id);
      simNormal += targetPickup;
      cursor = st;
    }
  }

  // Step 2: Deploy to shortage stations (and pick up any fault bikes at the same stop)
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
      urgent: faultQty > 0 || st.normalBikes <= 3,
      reason:
        faultQty > 0
          ? `정상 부족(${st.normalBikes}대) 배치 및 고장 ${st.faultBikes}대 동시 회수`
          : `정상 ${st.normalBikes}대 (적정 ${st.forecast.min}~${st.forecast.max}대) 부족 배치`,
    });
    usedIds.add(st.id);
    cursor = st;
  }

  // Step 3: Any remaining fault-only station if truck still has space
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
      reason: `고장 자전거 ${st.faultBikes}대 우선 회수`,
    });
    usedIds.add(st.id);
    simFault += faultQty;
    cursor = st;
  }

  // Step 4: Include所属 Center return if carrying or planning fault bikes, or requested explicitly
  if ((simFault > 0 || includeCenterReturn) && !usedIds.has(center.id)) {
    const rec = emptyQuantities();
    rec.centerUnloadFault = simFault;
    if (includeCenterReturn && simFault === 0 && simNormal > 0) {
      rec.centerUnloadNormal = simNormal;
    }
    const { km, etaMinutes } = estimateMove(center);
    activeStops.push({
      id: `stop-v${version}-${center.id}`,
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
          ? `회수 고장 자전거 ${simFault}대 센터 반납 (고장 자전거는 센터에서만 하차)`
          : '소속 센터 복귀 및 적재 정비',
    });
  }

  const stops = [
    ...completedStops,
    ...activeStops.map((stop, idx) => ({ ...stop, order: idx + 1 })),
  ];

  const unassignedCount = centerStations.filter(
    (s) => !usedIds.has(s.id) && (evaluateStation(s).status === 'surplus' || evaluateStation(s).status === 'shortage' || s.faultBikes > 0),
  ).length;

  return {
    version,
    centerId: center.id,
    driverId,
    generatedAt: now,
    stops,
    unassignedCount,
    summaryNote: note ?? `${center.name} 최신 재고·AI 적정 범위 기반 추천 동선 (v${version})`,
  };
}

export function incrementStopActual(stop: RouteStop, action: WorkAction): RouteStop {
  const actual = { ...stop.actual };
  switch (action) {
    case 'normal_pickup':
      actual.normalPickup += 1;
      break;
    case 'normal_deploy':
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
  }
  return { ...stop, status: 'in_progress', actual };
}
