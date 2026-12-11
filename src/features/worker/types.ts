import type { MapCoordinate } from './map-camera';

export const MAX_TRUCK_CAPACITY = 15;

export type Center = MapCoordinate & {
  id: string;
  code: string;
  name: string;
  address: string;
  regions: string[];
  registeredDrivers: number;
  activeDrivers: number;
};

export type DriverAccount = {
  id: string;
  loginId: string;
  password: string;
  name: string;
  centerId: string;
  badgeCode: string;
};

export type StationForecast = {
  min: number;
  max: number;
  updatedAt: number;
  windowLabel: string;
  stale?: boolean;
  missing?: boolean;
};

export type Station = MapCoordinate & {
  id: string;
  centerId: string;
  region: string;
  name: string;
  address: string;
  capacity: number;
  normalBikes: number;
  faultBikes: number;
  forecast: StationForecast;
};

export type BikeStatus = 'normal' | 'fault';
export type LocationType = 'station' | 'center';

export type BikeRecord = {
  id: string;
  status: BikeStatus;
  faultType?: string;
  faultSeverity?: 'high' | 'medium' | 'low';
  reportedAt?: number;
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

export type WorkAction =
  | 'normal_pickup'
  | 'normal_deploy'
  | 'fault_pickup'
  | 'center_unload_fault'
  | 'center_unload_normal'
  | 'center_load_normal';

export type RecommendedQuantities = {
  normalPickup: number;
  normalDeploy: number;
  faultPickup: number;
  centerUnloadFault: number;
  centerUnloadNormal: number;
  centerLoadNormal: number;
};

export type RouteStopStatus = 'pending' | 'arrived' | 'in_progress' | 'completed' | 'skipped';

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

export type WorkLog = {
  id: string;
  idempotencyKey: string;
  bikeId: string;
  action: WorkAction;
  driverId: string;
  locationType: LocationType;
  locationId: string;
  locationName: string;
  timestamp: number;
  status: 'success' | 'ambiguous' | 'failed';
  note?: string;
};

export type UncertainQrRequest = {
  id: string;
  bikeId: string;
  action: WorkAction;
  locationType: LocationType;
  locationId: string;
  locationName: string;
  requestedAt: number;
  willResolveTo: 'success' | 'failed';
  message: string;
};

export type OperationalAlert = {
  id: string;
  type: 'route_changed' | 'urgent_fault' | 'citizen_surge' | 'ai_warning' | 'system';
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

export type WorkerScreen = 'login' | 'station' | 'search' | 'notifications' | 'log' | 'profile';
