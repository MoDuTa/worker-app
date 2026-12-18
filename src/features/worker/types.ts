import type { MapCoordinate } from './map-camera';

export const MAX_TRUCK_CAPACITY = 15;
export const CANDIDATE_THRESHOLD = 3; // R-FOP-04: 최소 3대 이상 부족/초과 (0대 고갈·100% 포화 예외)
export const IMMINENT_ARRIVAL_RADIUS_M = 500; // R-FOP-04: 반경 500m 이내 도착 임박 보호
export const ROAD_DETOUR_FACTOR = 1.3; // F-FOP-09: 직선 거리 × 도로 보정 계수 1.3
export const UNCERTAIN_SCAN_AGE_MS = 15_000; // F-FOP-11: 15초 초과 미확정 건 자동 확인 대상
export const UNCERTAIN_POLL_INTERVAL_MS = 30_000; // F-FOP-11: 30초 주기 자동 확인

export type Center = MapCoordinate & {
  id: string;
  tenantId: string; // 3자리 지자체 번호 ('001'~'999')
  code: string;
  name: string;
  address: string;
  regions: string[];
  registeredDrivers: number;
  activeDrivers: number;
};

export type DriverLockStatus = 'normal' | 'suspending';

export type DriverAccount = {
  id: string;
  tenantId: string;
  loginId: string;
  password: string;
  name: string;
  centerId: string | null; // null이면 센터 미배정 (F-FOP-05 E1)
  badgeCode: string;
  lockStatus: DriverLockStatus; // 'suspending'이면 중지 처리 중 잠금 (F-FOP-05 E1 / F-FOP-10)
};

export type StationForecast = {
  min: number;
  target?: number; // AI 2시간 단위 적정 수량 (R-FOP-04)
  max: number;
  updatedAt: number;
  windowLabel: string;
  stale?: boolean;
  missing?: boolean;
};

export type Station = MapCoordinate & {
  id: string;
  tenantId: string;
  centerId: string;
  region: string;
  name: string;
  address: string;
  capacity: number;
  normalBikes: number;
  faultBikes: number;
  forecast: StationForecast;
};

// 팀 공통 용어: 이용 상태 (rental)
export type BikeRentalStatus =
  | 'undeployed' // 미배치 (신규 도입·정비 완료)
  | 'available' // 대기 (대여소 정상 거치)
  | 'rent_pending' // 대여 처리 중
  | 'renting' // 대여 중
  | 'temp_locked' // 임시잠금
  | 'in_transit' // 운송 중 (기사 트럭 적재)
  | 'in_maintenance' // 정비 중
  | 'unrecovered'; // 미회수

// 팀 공통 용어: 운영 상태 (bike)
export type BikeOperationStatus = 'operating' | 'inspection' | 'terminal_check';

export type BikeStatus = 'normal' | 'fault';
export type LocationType = 'station' | 'center';

export type BikeRecord = {
  id: string;
  tenantId: string;
  status: BikeStatus;
  rentalStatus: BikeRentalStatus;
  operationStatus: BikeOperationStatus;
  faultType?: string;
  faultSeverity?: 'high' | 'medium' | 'low';
  reportedAt?: number;
  linkedReportId?: string;
  reportCategory?: 'fault' | 'lost';
  reportSummary?: string;
  locationType: LocationType | 'truck';
  locationId: string; // stationId, centerId, or driverId
};

export type DriverLoad = {
  normalBikes: string[];
  faultBikes: string[];
};

export type WorkSession = {
  id: string;
  driverId: string;
  centerId: string;
  startedAt: number;
  endedAt?: number;
  active: boolean;
};

// 명세서 0.2 스캔 구분 + 작업 중 고장 발견(F-FOP-07 A2)
export type WorkAction =
  | 'normal_pickup' // 정상 회수 (대기 → 운송 중)
  | 'normal_deploy' // 정상 배치 (운송 중 → 대기)
  | 'initial_dock' // 미배치 최초 거치 (미배치 → 대기)
  | 'fault_pickup' // 고장·신고 회수 (대기·미회수 → 운송 중)
  | 'center_unload_fault' // 센터 하차(고장: 운송 중 → 정비 중)
  | 'center_unload_normal' // 센터 하차(정상: 운송 중 → 미배치)
  | 'center_load_normal' // 센터 상차(정상: 미배치 → 운송 중)
  | 'fault_found'; // 작업 중 고장 발견 (bike 점검 지정, 트럭 적재 건 정상 -1 / 고장 +1)

export type RecommendedQuantities = {
  normalPickup: number;
  normalDeploy: number;
  faultPickup: number;
  centerUnloadFault: number;
  centerUnloadNormal: number;
  centerLoadNormal: number;
};

export type LinkedReportSummary = {
  reportId: string;
  bikeId: string;
  category: 'fault' | 'lost';
  summary: string;
};

// 명세서 0.3 방문 계획 · 예정 작업 상태
export type RouteStopStatus = 'pending' | 'arrived' | 'in_progress' | 'completed' | 'skipped' | 'cancelled';

export type ManualRecoveryInfo = {
  bikeId: string;
  lastLocationText: string;
  lastSeenAt: number;
  linkedReportId?: string;
};

export type RouteStop = {
  id: string;
  order: number;
  targetType: LocationType;
  targetId: string;
  targetName: string;
  address: string;
  status: RouteStopStatus;
  recommended: RecommendedQuantities;
  actual: RecommendedQuantities;
  etaMinutes: number;
  distanceKm: number;
  reason: string;
  urgent?: boolean;
  isImminentArrival?: boolean; // 반경 500m 이내 도착 임박 보호 (R-FOP-04)
  linkedReports?: LinkedReportSummary[];
  manualRecovery?: ManualRecoveryInfo; // 대여소 밖 수동 회수 방문 (F-FOP-06, F-FOP-08 A2)
  skipReason?: string;
  cancelReason?: string;
};

export type RoutePlan = {
  version: number;
  centerId: string;
  driverId: string;
  generatedAt: number;
  stops: RouteStop[];
  unassignedCount: number;
  summaryNote: string;
};

// 명세서 0.2 스캔 상태: 처리 중 / 확정 / 실패
export type ScanRecordStatus = 'processing' | 'confirmed' | 'failed';

export type WorkLog = {
  id: string;
  scanUuid: string; // UUID 필수 멱등 키 (B.4)
  bikeId: string;
  action: WorkAction;
  driverId: string;
  locationType: LocationType;
  locationId: string;
  locationName: string;
  timestamp: number;
  status: ScanRecordStatus;
  note?: string;
};

export type UncertainQrRequest = {
  id: string;
  scanUuid: string;
  driverId: string;
  sessionId: string;
  stopId?: string;
  bikeId: string;
  action: WorkAction;
  locationType: LocationType;
  locationId: string;
  locationName: string;
  requestedAt: number;
  willResolveTo: 'confirmed' | 'failed';
  message: string;
  note?: string;
};

// 명세서 0.2 회수 미발견 반영 상태: 처리 중 / 장기 미회수 반영 완료(rental F-RNT-24) / 실패
export type NotFoundReportStatus = 'processing' | 'long_term_unrecovered' | 'failed';

export type TenantShutdownNotice = {
  scheduledAt: number;
  message: string;
};

export type NotFoundReport = {
  id: string;
  stopId: string;
  stationId: string;
  stationName: string;
  bikeId: string;
  reportId?: string;
  driverId: string;
  memo: string; // 최소 5자 · 최대 300자
  reportedAt: number;
  status: NotFoundReportStatus;
};

export type OperationalAlert = {
  id: string;
  type: 'route_changed' | 'urgent_fault' | 'citizen_surge' | 'ai_warning' | 'not_found' | 'system';
  title: string;
  body: string;
  timestamp: number;
  read: boolean;
  planVersion?: number;
};

export type ActiveWorkLocation = {
  type: LocationType;
  id: string;
  source: 'gps_candidate' | 'last_qr' | 'manual';
};

export type WorkerScreen = 'login' | 'station' | 'center' | 'search' | 'notifications' | 'log' | 'profile' | 'devtools';
