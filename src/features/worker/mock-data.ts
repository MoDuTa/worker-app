import type { BikeRecord, Center, DriverAccount, OperationalAlert, RoutePlan, Station, WorkLog } from './types';

const now = Date.now();
const hour = 3_600_000;
const day = 86_400_000;

export const centers: Center[] = [
  {
    id: 'center-a',
    tenantId: '001',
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
    tenantId: '001',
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
    tenantId: '001',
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
    tenantId: '001',
    loginId: 'driver01',
    password: '1234',
    name: '김도현',
    centerId: 'center-a',
    badgeCode: 'SD-104',
    lockStatus: 'normal',
  },
  {
    id: 'driver-02',
    tenantId: '001',
    loginId: 'driver02',
    password: '1234',
    name: '박서연',
    centerId: 'center-b',
    badgeCode: 'GJ-208',
    lockStatus: 'normal',
  },
  {
    id: 'driver-03',
    tenantId: '001',
    loginId: 'driver03',
    password: '1234',
    name: '이준호',
    centerId: 'center-c',
    badgeCode: 'DD-302',
    lockStatus: 'normal',
  },
];

export function createInitialStations(baseTime = now): Station[] {
  return [
    {
      id: 'st-seoul-forest',
      tenantId: '001',
      centerId: 'center-a',
      region: '성동구',
      name: '서울숲 입구',
      address: '서울 성동구 뚝섬로 273',
      latitude: 37.5443,
      longitude: 127.0376,
      capacity: 40,
      normalBikes: 32,
      faultBikes: 0,
      forecast: { min: 10, target: 15, max: 20, updatedAt: baseTime - 600_000, windowLabel: '10:00~12:00' },
    },
    {
      id: 'st-ttukseom',
      tenantId: '001',
      centerId: 'center-a',
      region: '성동구',
      name: '뚝섬역 4번출구',
      address: '서울 성동구 아차산로 18',
      latitude: 37.5472,
      longitude: 127.0473,
      capacity: 35,
      normalBikes: 3,
      faultBikes: 0,
      forecast: { min: 15, target: 20, max: 25, updatedAt: baseTime - 600_000, windowLabel: '10:00~12:00' },
    },
    {
      id: 'st-seongsu',
      tenantId: '001',
      centerId: 'center-a',
      region: '성동구',
      name: '성수역 3번출구',
      address: '서울 성동구 아차산로 100',
      latitude: 37.5446,
      longitude: 127.0561,
      capacity: 30,
      normalBikes: 6,
      faultBikes: 3,
      forecast: { min: 10, target: 14, max: 18, updatedAt: baseTime - 600_000, windowLabel: '10:00~12:00' },
    },
    {
      id: 'st-wangsimni',
      tenantId: '001',
      centerId: 'center-a',
      region: '성동구',
      name: '왕십리역 광장',
      address: '서울 성동구 왕십리광장로 17',
      latitude: 37.5614,
      longitude: 127.0379,
      capacity: 28,
      normalBikes: 12,
      faultBikes: 0,
      forecast: { min: 8, target: 12, max: 15, updatedAt: baseTime - 600_000, windowLabel: '10:00~12:00' },
    },
    {
      id: 'st-hanyang',
      tenantId: '001',
      centerId: 'center-a',
      region: '성동구',
      name: '한양대 정문',
      address: '서울 성동구 왕십리로 222',
      latitude: 37.5559,
      longitude: 127.0437,
      capacity: 25,
      normalBikes: 19,
      faultBikes: 1,
      forecast: { min: 8, target: 12, max: 16, updatedAt: baseTime - 9 * hour, windowLabel: '예측 미수신', stale: true },
    },
    {
      id: 'st-oksu',
      tenantId: '001',
      centerId: 'center-a',
      region: '성동구',
      name: '옥수역 3번출구',
      address: '서울 성동구 동호로 21',
      latitude: 37.5406,
      longitude: 127.0182,
      capacity: 24,
      normalBikes: 4,
      faultBikes: 0,
      forecast: { min: 10, target: 14, max: 18, updatedAt: baseTime - 600_000, windowLabel: '10:00~12:00' },
    },
    // Center B
    {
      id: 'st-konkuk',
      tenantId: '001',
      centerId: 'center-b',
      region: '광진구',
      name: '건대입구역 2번출구',
      address: '서울 광진구 아차산로 243',
      latitude: 37.5404,
      longitude: 127.0692,
      capacity: 36,
      normalBikes: 29,
      faultBikes: 1,
      forecast: { min: 12, max: 20, updatedAt: baseTime - 600_000, windowLabel: '08:00~16:00' },
    },
    {
      id: 'st-children-park',
      tenantId: '001',
      centerId: 'center-b',
      region: '광진구',
      name: '어린이대공원 정문',
      address: '서울 광진구 능동로 216',
      latitude: 37.5482,
      longitude: 127.0746,
      capacity: 30,
      normalBikes: 4,
      faultBikes: 2,
      forecast: { min: 14, max: 22, updatedAt: baseTime - 600_000, windowLabel: '08:00~16:00' },
    },
    {
      id: 'st-sagajeong',
      tenantId: '001',
      centerId: 'center-b',
      region: '중랑구',
      name: '사가정역 1번출구',
      address: '서울 중랑구 면목로 310',
      latitude: 37.5808,
      longitude: 127.0884,
      capacity: 26,
      normalBikes: 5,
      faultBikes: 0,
      forecast: { min: 10, target: 14, max: 18, updatedAt: baseTime - 600_000, windowLabel: '10:00~12:00' },
    },
    // Center C
    {
      id: 'st-cheongnyangni',
      tenantId: '001',
      centerId: 'center-c',
      region: '동대문구',
      name: '청량리역 환승광장',
      address: '서울 동대문구 왕산로 214',
      latitude: 37.5802,
      longitude: 127.0485,
      capacity: 35,
      normalBikes: 27,
      faultBikes: 0,
      forecast: { min: 10, target: 14, max: 18, updatedAt: baseTime - 600_000, windowLabel: '10:00~12:00' },
    },
    {
      id: 'st-hoegi',
      tenantId: '001',
      centerId: 'center-c',
      region: '동대문구',
      name: '회기역 1번출구',
      address: '서울 동대문구 회기로 196',
      latitude: 37.5897,
      longitude: 127.058,
      capacity: 28,
      normalBikes: 4,
      faultBikes: 2,
      forecast: { min: 12, max: 20, updatedAt: baseTime - 600_000, windowLabel: '08:00~16:00' },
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
    extra?: Partial<BikeRecord>,
  ) => {
    for (let i = 0; i < count; i++) {
      const rentalStatus =
        extra?.rentalStatus ??
        (locationType === 'truck' ? 'in_transit' : locationType === 'center' ? 'undeployed' : 'available');
      const operationStatus = extra?.operationStatus ?? (status === 'fault' ? 'inspection' : 'operating');
      list.push({
        id: 'MDT-' + seq++,
        tenantId: '001',
        status,
        rentalStatus,
        operationStatus,
        locationType,
        locationId,
        ...(status === 'fault'
          ? {
              faultType: extra?.faultType ?? '브레이크 이상',
              faultSeverity: extra?.faultSeverity ?? 'high',
              reportedAt: baseTime - (i + 1) * 1_800_000,
            }
          : {}),
        ...extra,
      });
    }
  };

  // driver-01 트럭에 이미 적재된 정상 자전거 2대 (MDT-1001, MDT-1002)
  add(2, 'normal', 'truck', 'driver-01');
  // 서울숲 입구 정상 자전거 10대 (MDT-1003 ~ MDT-1012)
  add(10, 'normal', 'station', 'st-seoul-forest');
  // 뚝섬역 정상 3대
  add(3, 'normal', 'station', 'st-ttukseom');
  // 성수역 정상 4대 + 고장·신고 회수 3대 (report 연계 정보 포함)
  add(4, 'normal', 'station', 'st-seongsu');
  add(1, 'fault', 'station', 'st-seongsu', {
    faultType: '체인 이탈',
    faultSeverity: 'high',
    linkedReportId: 'RPT-2041',
    reportCategory: 'fault',
    reportSummary: '체인 이탈로 주행 불가 (시민 신고)',
  });
  add(1, 'fault', 'station', 'st-seongsu', {
    faultType: '뒷바퀴 펑크',
    faultSeverity: 'high',
    linkedReportId: 'RPT-2042',
    reportCategory: 'fault',
    reportSummary: '뒷바퀴 공기 완전 빠짐',
  });
  add(1, 'fault', 'station', 'st-seongsu', {
    faultType: '분실 신고 회수',
    faultSeverity: 'medium',
    operationStatus: 'operating',
    linkedReportId: 'RPT-2043',
    reportCategory: 'lost',
    reportSummary: '대여소 거치 분실 신고 자전거 회수 요청',
  });

  // 왕십리 · 한양대 · 옥수
  add(4, 'normal', 'station', 'st-wangsimni');
  add(4, 'normal', 'station', 'st-hanyang');
  add(1, 'fault', 'station', 'st-hanyang', {
    faultType: 'QR 단말 오류',
    faultSeverity: 'medium',
    operationStatus: 'terminal_check',
    linkedReportId: 'RPT-2049',
    reportCategory: 'fault',
    reportSummary: 'QR 잠금 해제 응답 없음',
  });
  add(3, 'normal', 'station', 'st-oksu');

  // 센터 A 보관 미배치 정상 자전거
  add(6, 'normal', 'center', 'center-a', { rentalStatus: 'undeployed' });

  // Center B & C sample bikes
  add(10, 'normal', 'station', 'st-konkuk');
  add(1, 'fault', 'station', 'st-konkuk', {
    faultType: '브레이크 이상',
    linkedReportId: 'RPT-2101',
    reportCategory: 'fault',
    reportSummary: '앞 브레이크 제동 불가',
  });
  add(3, 'normal', 'station', 'st-children-park');
  add(2, 'fault', 'station', 'st-children-park', {
    faultType: '페달 파손',
    linkedReportId: 'RPT-2102',
    reportCategory: 'fault',
    reportSummary: '좌측 페달 이탈',
  });
  add(4, 'normal', 'center', 'center-b', { rentalStatus: 'undeployed' });

  add(10, 'normal', 'station', 'st-cheongnyangni');
  add(3, 'normal', 'station', 'st-hoegi');
  add(2, 'fault', 'station', 'st-hoegi', {
    faultType: '핸들 틀어짐',
    linkedReportId: 'RPT-2201',
    reportCategory: 'fault',
    reportSummary: '핸들 고정 불량',
  });
  add(4, 'normal', 'center', 'center-c', { rentalStatus: 'undeployed' });

  // F-FOP-07 A1 체험: 신규·정비 완료 미배치 자전거 (자동 순번과 충돌 없는 별도 ID 대역)
  list.push(
    {
      id: 'MDT-9001',
      tenantId: '001',
      status: 'normal',
      rentalStatus: 'undeployed',
      operationStatus: 'operating',
      locationType: 'center',
      locationId: 'center-a',
    },
    {
      id: 'MDT-9002',
      tenantId: '001',
      status: 'normal',
      rentalStatus: 'undeployed',
      operationStatus: 'operating',
      locationType: 'center',
      locationId: 'center-a',
    },
    // F-FOP-07 E1 체험: 대여 중 스캔 차단 테스트용
    {
      id: 'MDT-9099',
      tenantId: '001',
      status: 'normal',
      rentalStatus: 'renting',
      operationStatus: 'operating',
      locationType: 'station',
      locationId: 'st-seoul-forest',
    },
  );

  return list;
}

export function createInitialLogs(baseTime = now): WorkLog[] {
  return [
    {
      id: 'log-seed-1',
      scanUuid: '11111111-1111-4111-8111-111111111101',
      bikeId: 'MDT-0941',
      action: 'normal_pickup',
      driverId: 'driver-01',
      locationType: 'station',
      locationId: 'st-wangsimni',
      locationName: '왕십리역 광장',
      timestamp: baseTime - 2 * hour,
      status: 'confirmed',
      note: '오전 과잉 재고 회수',
    },
    {
      id: 'log-seed-2',
      scanUuid: '11111111-1111-4111-8111-111111111102',
      bikeId: 'MDT-0942',
      action: 'normal_pickup',
      driverId: 'driver-01',
      locationType: 'station',
      locationId: 'st-wangsimni',
      locationName: '왕십리역 광장',
      timestamp: baseTime - 2 * hour + 45_000,
      status: 'confirmed',
      note: '오전 과잉 재고 회수',
    },
    {
      id: 'log-seed-3',
      scanUuid: '11111111-1111-4111-8111-111111111103',
      bikeId: 'MDT-0941',
      action: 'normal_deploy',
      driverId: 'driver-01',
      locationType: 'station',
      locationId: 'st-oksu',
      locationName: '옥수역 3번출구',
      timestamp: baseTime - 1.5 * hour,
      status: 'confirmed',
      note: '출근 시간 부족 보충',
    },
    {
      id: 'log-seed-4',
      scanUuid: '11111111-1111-4111-8111-111111111104',
      bikeId: 'MDT-0880',
      action: 'fault_pickup',
      driverId: 'driver-01',
      locationType: 'station',
      locationId: 'st-seongsu',
      locationName: '성수역 3번출구',
      timestamp: baseTime - day - hour,
      status: 'confirmed',
      note: '브레이크 이상 신고 회수',
    },
    {
      id: 'log-seed-5',
      scanUuid: '11111111-1111-4111-8111-111111111105',
      bikeId: 'MDT-0880',
      action: 'center_unload_fault',
      driverId: 'driver-01',
      locationType: 'center',
      locationId: 'center-a',
      locationName: '성동 A 센터',
      timestamp: baseTime - day,
      status: 'confirmed',
      note: '센터 정비 구역 입고 하차 완료 (EV-FOP-02)',
    },
    {
      id: 'log-seed-6',
      scanUuid: '11111111-1111-4111-8111-111111111106',
      bikeId: 'MDT-0712',
      action: 'normal_deploy',
      driverId: 'driver-01',
      locationType: 'station',
      locationId: 'st-ttukseom',
      locationName: '뚝섬역 4번출구',
      timestamp: baseTime - 3 * day,
      status: 'confirmed',
      note: '주말 수요 대응 배치',
    },
  ];
}

export function createInitialAlerts(baseTime = now): OperationalAlert[] {
  return [
    {
      id: 'alert-seed-1',
      type: 'route_changed',
      title: '5분 실시간 재고 비교 · 추천 노선 v1 갱신',
      body: '성동 A 센터 v1 계획: 서울숲 입구(정상 8대 회수) → 뚝섬역 4번출구(정상 8대 배치) → 성수역 3번출구(배치 2·고장·신고 3대 회수) 순서를 권장합니다.',
      timestamp: baseTime - 300_000,
      read: false,
      planVersion: 1,
    },
    {
      id: 'alert-seed-2',
      type: 'ai_warning',
      title: '한양대 정문 AI 예측 미수신',
      body: '적정 재고 예측이 만료되어 별도 대체 기준 없이 자동 재배치 후보에서 제외되었습니다.',
      timestamp: baseTime - 900_000,
      read: true,
    },
  ];
}

export function centerFor(centerId: string | null | undefined): Center {
  return centers.find((item) => item.id === centerId) ?? centers[0];
}

export function createSeedRoutePlanA(baseTime = now): RoutePlan {
  return {
    version: 1,
    centerId: 'center-a',
    driverId: 'driver-01',
    generatedAt: baseTime - 300_000,
    unassignedCount: 1,
    summaryNote: '성동 A 센터 5분 실시간 재고·AI 예측 기반 추천 노선 (v1)',
    stops: [
      {
        id: 'stop-seed-wangsimni',
        order: 0,
        targetType: 'station',
        targetId: 'st-wangsimni',
        targetName: '왕십리역 광장',
        address: '서울 성동구 왕십리광장로 17',
        status: 'completed',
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
        distanceKm: 0.8,
        reason: '오전 과잉 재고 2대 회수 완료',
      },
      {
        id: 'stop-seed-seoul-forest',
        order: 1,
        targetType: 'station',
        targetId: 'st-seoul-forest',
        targetName: '서울숲 입구',
        address: '서울 성동구 뚝섬로 273',
        status: 'arrived',
        isImminentArrival: true,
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
        distanceKm: 1.8,
        reason: '현재 정상 32대 (AI 적정 10~20대) · 3대 이상 초과 회수',
      },
      {
        id: 'stop-seed-ttukseom',
        order: 2,
        targetType: 'station',
        targetId: 'st-ttukseom',
        targetName: '뚝섬역 4번출구',
        address: '서울 성동구 아차산로 18',
        status: 'pending',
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
        distanceKm: 1.2,
        reason: '현재 정상 3대 (AI 적정 15~25대) · 출근 수요 부족 배치',
        urgent: true,
      },
      {
        id: 'stop-seed-seongsu',
        order: 3,
        targetType: 'station',
        targetId: 'st-seongsu',
        targetName: '성수역 3번출구',
        address: '서울 성동구 아차산로 100',
        status: 'pending',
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
        distanceKm: 1.0,
        reason: '정상 6대 부족 보충(2대 배치) 및 고장·신고 3대 동시 회수',
        urgent: true,
        linkedReports: [
          { reportId: 'RPT-2041', bikeId: 'MDT-1020', category: 'fault', summary: '체인 이탈로 주행 불가 (시민 신고)' },
          { reportId: 'RPT-2042', bikeId: 'MDT-1021', category: 'fault', summary: '뒷바퀴 공기 완전 빠짐' },
          { reportId: 'RPT-2043', bikeId: 'MDT-1022', category: 'lost', summary: '대여소 거치 분실 신고 자전거 회수 요청' },
        ],
      },
      {
        id: 'stop-seed-center-a',
        order: 4,
        targetType: 'center',
        targetId: 'center-a',
        targetName: '성동 A 센터',
        address: '서울 성동구 왕십리로 240',
        status: 'pending',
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
        distanceKm: 2.7,
        reason: '회수 고장 자전거 3대 정비 구역 입고 하차 (고장 자전거 센터 전용)',
      },
    ],
  };
}
