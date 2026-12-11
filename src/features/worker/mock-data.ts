import type { BikeRecord, Center, DriverAccount, OperationalAlert, Station, WorkLog } from './types';

const now = Date.now();
const hour = 3_600_000;
const day = 86_400_000;

export const centers: Center[] = [
  {
    id: 'center-a',
    code: 'CTR-A',
    name: '성동 A 센터',
    address: '서울 성동구 왕십리로 240',
    latitude: 37.5568,
    longitude: 127.0372,
    regions: ['성동구'],
    registeredDrivers: 5,
    activeDrivers: 3,
  },
  {
    id: 'center-b',
    code: 'CTR-B',
    name: '광진·중랑 B 센터',
    address: '서울 광진구 능동로 216',
    latitude: 37.5494,
    longitude: 127.0792,
    regions: ['광진구', '중랑구'],
    registeredDrivers: 8,
    activeDrivers: 5,
  },
  {
    id: 'center-c',
    code: 'CTR-C',
    name: '동대문 C 센터',
    address: '서울 동대문구 왕산로 198',
    latitude: 37.5801,
    longitude: 127.0462,
    regions: ['동대문구'],
    registeredDrivers: 3,
    activeDrivers: 2,
  },
];

export const driverAccounts: DriverAccount[] = [
  {
    id: 'driver-01',
    loginId: 'driver01',
    password: '1234',
    name: '김도현',
    centerId: 'center-a',
    badgeCode: 'SD-104',
  },
  {
    id: 'driver-02',
    loginId: 'driver02',
    password: '1234',
    name: '박서연',
    centerId: 'center-b',
    badgeCode: 'GJ-208',
  },
  {
    id: 'driver-03',
    loginId: 'driver03',
    password: '1234',
    name: '이준호',
    centerId: 'center-c',
    badgeCode: 'DD-302',
  },
];

export function createInitialStations(baseTime = now): Station[] {
  return [
    // Center A (성동구) — matches PDF examples (32/10~20, 3/15~25, fault pickup, optimal 12/8~15, AI stale)
    {
      id: 'st-seoul-forest',
      centerId: 'center-a',
      region: '성동구',
      name: '서울숲 입구',
      address: '서울 성동구 뚝섬로 273',
      latitude: 37.5443,
      longitude: 127.0376,
      capacity: 40,
      normalBikes: 32,
      faultBikes: 0,
      forecast: { min: 10, max: 20, updatedAt: baseTime - 600_000, windowLabel: '10:00~12:00' },
    },
    {
      id: 'st-ttukseom',
      centerId: 'center-a',
      region: '성동구',
      name: '뚝섬역 4번출구',
      address: '서울 성동구 아차산로 18',
      latitude: 37.5472,
      longitude: 127.0473,
      capacity: 35,
      normalBikes: 3,
      faultBikes: 0,
      forecast: { min: 15, max: 25, updatedAt: baseTime - 600_000, windowLabel: '10:00~12:00' },
    },
    {
      id: 'st-seongsu',
      centerId: 'center-a',
      region: '성동구',
      name: '성수역 3번출구',
      address: '서울 성동구 아차산로 100',
      latitude: 37.5446,
      longitude: 127.0561,
      capacity: 30,
      normalBikes: 6,
      faultBikes: 3,
      forecast: { min: 10, max: 18, updatedAt: baseTime - 600_000, windowLabel: '10:00~12:00' },
    },
    {
      id: 'st-wangsimni',
      centerId: 'center-a',
      region: '성동구',
      name: '왕십리역 광장',
      address: '서울 성동구 왕십리광장로 17',
      latitude: 37.5614,
      longitude: 127.0379,
      capacity: 28,
      normalBikes: 12,
      faultBikes: 0,
      forecast: { min: 8, max: 15, updatedAt: baseTime - 600_000, windowLabel: '10:00~12:00' },
    },
    {
      id: 'st-hanyang',
      centerId: 'center-a',
      region: '성동구',
      name: '한양대 정문',
      address: '서울 성동구 왕십리로 222',
      latitude: 37.5559,
      longitude: 127.0437,
      capacity: 25,
      normalBikes: 19,
      faultBikes: 1,
      forecast: { min: 8, max: 16, updatedAt: baseTime - 3 * hour, windowLabel: '07:00~09:00', stale: true },
    },
    {
      id: 'st-oksu',
      centerId: 'center-a',
      region: '성동구',
      name: '옥수역 3번출구',
      address: '서울 성동구 동호로 21',
      latitude: 37.5406,
      longitude: 127.0182,
      capacity: 24,
      normalBikes: 4,
      faultBikes: 0,
      forecast: { min: 10, max: 18, updatedAt: baseTime - 600_000, windowLabel: '10:00~12:00' },
    },
    // Center B (광진구·중랑구)
    {
      id: 'st-konkuk',
      centerId: 'center-b',
      region: '광진구',
      name: '건대입구역 2번출구',
      address: '서울 광진구 아차산로 243',
      latitude: 37.5404,
      longitude: 127.0692,
      capacity: 36,
      normalBikes: 29,
      faultBikes: 1,
      forecast: { min: 12, max: 20, updatedAt: baseTime - 600_000, windowLabel: '10:00~12:00' },
    },
    {
      id: 'st-children-park',
      centerId: 'center-b',
      region: '광진구',
      name: '어린이대공원 정문',
      address: '서울 광진구 능동로 216',
      latitude: 37.5482,
      longitude: 127.0746,
      capacity: 30,
      normalBikes: 4,
      faultBikes: 2,
      forecast: { min: 14, max: 22, updatedAt: baseTime - 600_000, windowLabel: '10:00~12:00' },
    },
    {
      id: 'st-sagajeong',
      centerId: 'center-b',
      region: '중랑구',
      name: '사가정역 1번출구',
      address: '서울 중랑구 면목로 310',
      latitude: 37.5808,
      longitude: 127.0884,
      capacity: 26,
      normalBikes: 5,
      faultBikes: 0,
      forecast: { min: 10, max: 18, updatedAt: baseTime - 600_000, windowLabel: '10:00~12:00' },
    },
    // Center C (동대문구)
    {
      id: 'st-cheongnyangni',
      centerId: 'center-c',
      region: '동대문구',
      name: '청량리역 환승광장',
      address: '서울 동대문구 왕산로 214',
      latitude: 37.5802,
      longitude: 127.0485,
      capacity: 35,
      normalBikes: 27,
      faultBikes: 0,
      forecast: { min: 10, max: 18, updatedAt: baseTime - 600_000, windowLabel: '10:00~12:00' },
    },
    {
      id: 'st-hoegi',
      centerId: 'center-c',
      region: '동대문구',
      name: '회기역 1번출구',
      address: '서울 동대문구 회기로 196',
      latitude: 37.5897,
      longitude: 127.058,
      capacity: 28,
      normalBikes: 4,
      faultBikes: 2,
      forecast: { min: 12, max: 20, updatedAt: baseTime - 600_000, windowLabel: '10:00~12:00' },
    },
  ];
}

export function createInitialBikes(baseTime = now): BikeRecord[] {
  const list: BikeRecord[] = [];
  let seq = 1001;
  const add = (
    count: number,
    status: 'normal' | 'fault',
    locationType: 'station' | 'center' | 'truck',
    locationId: string,
    faultType?: string,
    faultSeverity?: 'high' | 'medium' | 'low',
  ) => {
    for (let i = 0; i < count; i++) {
      list.push({
        id: 'MDT-' + seq++,
        status,
        locationType,
        locationId,
        ...(status === 'fault'
          ? {
              faultType: faultType ?? '브레이크 이상',
              faultSeverity: faultSeverity ?? 'high',
              reportedAt: baseTime - (i + 1) * 1_800_000,
            }
          : {}),
      });
    }
  };

  // Sample bikes already loaded on driver-01's truck (from completed morning pickup at Wangsimni)
  add(2, 'normal', 'truck', 'driver-01');
  // Sample bikes at Seoul Forest (for normal pickup)
  add(10, 'normal', 'station', 'st-seoul-forest');
  // Sample bikes at Ttukseom
  add(3, 'normal', 'station', 'st-ttukseom');
  // Sample bikes at Seongsu (normal + 3 fault)
  add(4, 'normal', 'station', 'st-seongsu');
  add(1, 'fault', 'station', 'st-seongsu', '체인 이탈', 'high');
  add(1, 'fault', 'station', 'st-seongsu', '뒷바퀴 펑크', 'high');
  add(1, 'fault', 'station', 'st-seongsu', '안장 파손', 'medium');
  // Wangsimni & Hanyang & Oksu
  add(4, 'normal', 'station', 'st-wangsimni');
  add(4, 'normal', 'station', 'st-hanyang');
  add(1, 'fault', 'station', 'st-hanyang', 'QR 단말 오류', 'medium');
  add(3, 'normal', 'station', 'st-oksu');
  // Center A stock (for center normal loading)
  add(6, 'normal', 'center', 'center-a');

  // Center B & C sample bikes
  add(10, 'normal', 'station', 'st-konkuk');
  add(1, 'fault', 'station', 'st-konkuk', '브레이크 이상', 'high');
  add(3, 'normal', 'station', 'st-children-park');
  add(2, 'fault', 'station', 'st-children-park', '페달 파손', 'high');
  add(4, 'normal', 'center', 'center-b');

  add(10, 'normal', 'station', 'st-cheongnyangni');
  add(3, 'normal', 'station', 'st-hoegi');
  add(2, 'fault', 'station', 'st-hoegi', '핸들 틀어짐', 'high');
  add(4, 'normal', 'center', 'center-c');

  return list;
}

export function createInitialLogs(baseTime = now): WorkLog[] {
  return [
    {
      id: 'log-seed-1',
      idempotencyKey: 'seed-1',
      bikeId: 'MDT-0941',
      action: 'normal_pickup',
      driverId: 'driver-01',
      locationType: 'station',
      locationId: 'st-wangsimni',
      locationName: '왕십리역 광장',
      timestamp: baseTime - 2 * hour,
      status: 'success',
      note: '오전 과잉 재고 회수',
    },
    {
      id: 'log-seed-2',
      idempotencyKey: 'seed-2',
      bikeId: 'MDT-0942',
      action: 'normal_pickup',
      driverId: 'driver-01',
      locationType: 'station',
      locationId: 'st-wangsimni',
      locationName: '왕십리역 광장',
      timestamp: baseTime - 2 * hour + 45_000,
      status: 'success',
      note: '오전 과잉 재고 회수',
    },
    {
      id: 'log-seed-3',
      idempotencyKey: 'seed-3',
      bikeId: 'MDT-0941',
      action: 'normal_deploy',
      driverId: 'driver-01',
      locationType: 'station',
      locationId: 'st-oksu',
      locationName: '옥수역 3번출구',
      timestamp: baseTime - 1.5 * hour,
      status: 'success',
      note: '출근 시간 부족 보충',
    },
    {
      id: 'log-seed-4',
      idempotencyKey: 'seed-4',
      bikeId: 'MDT-0880',
      action: 'fault_pickup',
      driverId: 'driver-01',
      locationType: 'station',
      locationId: 'st-seongsu',
      locationName: '성수역 3번출구',
      timestamp: baseTime - day - hour,
      status: 'success',
      note: '브레이크 이상 신고 회수',
    },
    {
      id: 'log-seed-5',
      idempotencyKey: 'seed-5',
      bikeId: 'MDT-0880',
      action: 'center_unload_fault',
      driverId: 'driver-01',
      locationType: 'center',
      locationId: 'center-a',
      locationName: '성동 A 센터',
      timestamp: baseTime - day,
      status: 'success',
      note: '센터 정비 구역 하차 완료',
    },
    {
      id: 'log-seed-6',
      idempotencyKey: 'seed-6',
      bikeId: 'MDT-0712',
      action: 'normal_deploy',
      driverId: 'driver-01',
      locationType: 'station',
      locationId: 'st-ttukseom',
      locationName: '뚝섬역 4번출구',
      timestamp: baseTime - 3 * day,
      status: 'success',
      note: '주말 수요 대응 배치',
    },
  ];
}

export function createInitialAlerts(baseTime = now): OperationalAlert[] {
  return [
    {
      id: 'alert-seed-1',
      type: 'route_changed',
      title: '추천 동선이 최신 재고 기준으로 갱신됐어요',
      body: '성동 A 센터 v1 계획: 서울숲 입구(과잉 32대) → 뚝섬역 4번출구(부족 3대) → 성수역 3번출구(고장 3대) 순서를 권장합니다.',
      timestamp: baseTime - 300_000,
      read: false,
      planVersion: 1,
    },
    {
      id: 'alert-seed-2',
      type: 'ai_warning',
      title: '한양대 정문 AI 적정 예측 갱신 지연',
      body: '마지막 예측 시각이 3시간 전입니다. 안전 대체 기준이 적용되어 우선 추천에서 제외되었습니다.',
      timestamp: baseTime - 900_000,
      read: true,
    },
  ];
}

export function centerFor(centerId: string): Center {
  return centers.find((item) => item.id === centerId) ?? centers[0];
}

/**
 * Rich initial bus-route example for Center A (성동구):
 * - Completed: 왕십리역 광장 (정상 2대 회수 완료) -> 트럭 정상 2대 적재
 * - 1번 (진행 중): 서울숲 입구 (정상 8대 회수) -> 작업 후 정상 10대
 * - 2번 (예정): 뚝섬역 4번출구 (정상 8대 배치) -> 작업 후 정상 2대
 * - 3번 (예정 · 우선): 성수역 3번출구 (정상 2대 배치 · 고장 3대 회수) -> 작업 후 정상 0대 · 고장 3대
 * - 4번 (종점 · 센터): 성동 A 센터 (고장 3대 하차) -> 작업 후 0대
 */
export function createSeedRoutePlanA(baseTime = now) {
  return {
    version: 1,
    centerId: 'center-a',
    driverId: 'driver-01',
    generatedAt: baseTime - 300_000,
    unassignedCount: 1,
    summaryNote: '성동 A 센터 오전 추천 노선 (v1) · 정상 재배치 및 고장 회수',
    stops: [
      {
        id: 'stop-seed-wangsimni',
        order: 0,
        targetType: 'station' as const,
        targetId: 'st-wangsimni',
        targetName: '왕십리역 광장',
        address: '서울 성동구 왕십리광장로 17',
        status: 'completed' as const,
        recommended: {
          normalPickup: 2,
          normalDeploy: 0,
          faultPickup: 0,
          centerUnloadFault: 0,
          centerUnloadNormal: 0,
          centerLoadNormal: 0,
        },
        actual: {
          normalPickup: 2,
          normalDeploy: 0,
          faultPickup: 0,
          centerUnloadFault: 0,
          centerUnloadNormal: 0,
          centerLoadNormal: 0,
        },
        etaMinutes: 0,
        distanceKm: 0.6,
        reason: '오전 과잉 재고 2대 회수 완료',
      },
      {
        id: 'stop-seed-seoul-forest',
        order: 1,
        targetType: 'station' as const,
        targetId: 'st-seoul-forest',
        targetName: '서울숲 입구',
        address: '서울 성동구 뚝섬로 273',
        status: 'arrived' as const,
        recommended: {
          normalPickup: 8,
          normalDeploy: 0,
          faultPickup: 0,
          centerUnloadFault: 0,
          centerUnloadNormal: 0,
          centerLoadNormal: 0,
        },
        actual: {
          normalPickup: 0,
          normalDeploy: 0,
          faultPickup: 0,
          centerUnloadFault: 0,
          centerUnloadNormal: 0,
          centerLoadNormal: 0,
        },
        etaMinutes: 5,
        distanceKm: 1.4,
        reason: '현재 정상 32대 (AI 적정 10~20대) · 과잉 재고 회수',
      },
      {
        id: 'stop-seed-ttukseom',
        order: 2,
        targetType: 'station' as const,
        targetId: 'st-ttukseom',
        targetName: '뚝섬역 4번출구',
        address: '서울 성동구 아차산로 18',
        status: 'pending' as const,
        recommended: {
          normalPickup: 0,
          normalDeploy: 8,
          faultPickup: 0,
          centerUnloadFault: 0,
          centerUnloadNormal: 0,
          centerLoadNormal: 0,
        },
        actual: {
          normalPickup: 0,
          normalDeploy: 0,
          faultPickup: 0,
          centerUnloadFault: 0,
          centerUnloadNormal: 0,
          centerLoadNormal: 0,
        },
        etaMinutes: 6,
        distanceKm: 0.9,
        reason: '현재 정상 3대 (AI 적정 15~25대) · 출근 수요 부족 배치',
        urgent: true,
      },
      {
        id: 'stop-seed-seongsu',
        order: 3,
        targetType: 'station' as const,
        targetId: 'st-seongsu',
        targetName: '성수역 3번출구',
        address: '서울 성동구 아차산로 100',
        status: 'pending' as const,
        recommended: {
          normalPickup: 0,
          normalDeploy: 2,
          faultPickup: 3,
          centerUnloadFault: 0,
          centerUnloadNormal: 0,
          centerLoadNormal: 0,
        },
        actual: {
          normalPickup: 0,
          normalDeploy: 0,
          faultPickup: 0,
          centerUnloadFault: 0,
          centerUnloadNormal: 0,
          centerLoadNormal: 0,
        },
        etaMinutes: 5,
        distanceKm: 0.8,
        reason: '정상 6대 부족 보충(2대 배치) 및 고장 신고 3대 동시 회수',
        urgent: true,
      },
      {
        id: 'stop-seed-center-a',
        order: 4,
        targetType: 'center' as const,
        targetId: 'center-a',
        targetName: '성동 A 센터',
        address: '서울 성동구 왕십리로 240',
        status: 'pending' as const,
        recommended: {
          normalPickup: 0,
          normalDeploy: 0,
          faultPickup: 0,
          centerUnloadFault: 3,
          centerUnloadNormal: 0,
          centerLoadNormal: 0,
        },
        actual: {
          normalPickup: 0,
          normalDeploy: 0,
          faultPickup: 0,
          centerUnloadFault: 0,
          centerUnloadNormal: 0,
          centerLoadNormal: 0,
        },
        etaMinutes: 9,
        distanceKm: 2.1,
        reason: '회수한 고장 자전거 3대 정비 구역 하차 (고장 자전거 센터 전용)',
      },
    ],
  };
}
