import type { MapCoordinate } from './map-camera';
import type {
  Center,
  DriverLoad,
  LocationType,
  NotFoundReport,
  RoutePlan,
  WorkAction,
  WorkLog,
  WorkSession,
} from './types';

/**
 * RFC 4122 UUID v4 generator for QR scan idempotency keys (부록 B.4: 스캔 고유값 UUID 필수).
 */
export function createScanUuid(): string {
  const randomHex = (len: number) => {
    let out = '';
    for (let i = 0; i < len; i++) {
      out += Math.floor(Math.random() * 16).toString(16);
    }
    return out;
  };
  const variant = (8 + Math.floor(Math.random() * 4)).toString(16);
  return `${randomHex(8)}-${randomHex(4)}-4${randomHex(3)}-${variant}${randomHex(3)}-${randomHex(12)}`;
}

// =========================================================================
// 부록 B.4 기능과 API 대응 — Driver API 13종 엔드포인트 상수 & 요청/응답 계약
// =========================================================================

export const DRIVER_API_ENDPOINTS = {
  // F-FOP-05
  getHome: 'GET /driver/home',
  startSession: 'POST /driver/sessions/start',
  endSession: 'POST /driver/sessions/end',
  // F-FOP-06
  getRoute: 'GET /driver/route',
  skipStop: (stopId: string) => `POST /driver/route/stops/${stopId}/skip`,
  getHistory: 'GET /driver/history',
  // F-FOP-07
  scanPickup: 'POST /driver/scans/pickup',
  scanDock: 'POST /driver/scans/dock',
  scanFaultFound: 'POST /driver/scans/fault-found',
  completeStop: (stopId: string) => `POST /driver/route/stops/${stopId}/complete`,
  // F-FOP-08
  scanRecover: 'POST /driver/scans/recover',
  scanCenterUnload: 'POST /driver/scans/center-unload',
  reportNotFound: (stopId: string, bikeId: string) =>
    `POST /driver/route/stops/${stopId}/bikes/${bikeId}/not-found`,
} as const;

export function endpointForAction(action: WorkAction): string {
  switch (action) {
    case 'normal_pickup':
    case 'center_load_normal':
      return DRIVER_API_ENDPOINTS.scanPickup;
    case 'normal_deploy':
    case 'initial_dock':
      return DRIVER_API_ENDPOINTS.scanDock;
    case 'fault_found':
      return DRIVER_API_ENDPOINTS.scanFaultFound;
    case 'fault_pickup':
      return DRIVER_API_ENDPOINTS.scanRecover;
    case 'center_unload_fault':
    case 'center_unload_normal':
      return DRIVER_API_ENDPOINTS.scanCenterUnload;
  }
}

export type DriverHomeResponse = {
  session: WorkSession | null;
  center: Center | null;
  load: DriverLoad;
  remainingCapacity: number;
  routePlan: RoutePlan | null;
};

export type StartSessionRequest = {
  gps?: MapCoordinate | null;
};

export type SkipStopRequest = {
  stopId: string;
  reason: string; // 필수, 최대 200자
};

export type NotFoundReportRequest = {
  stopId: string;
  bikeId: string;
  memo: string; // 최소 5자, 최대 300자
};

export type QrScanRequest = {
  scanUuid: string; // UUID 필수 멱등 키
  bikeId: string;
  action: WorkAction;
  locationType: LocationType;
  locationId: string;
  scannedAt: number;
  gps?: MapCoordinate | null;
  faultMemo?: string; // fault_found 시 필수, 최대 200자
};

export type HistoryQuery = {
  startDate?: string; // YYYY-MM-DD
  endDate?: string; // YYYY-MM-DD
  page?: number;
  pageSize?: number; // 기본 20, 최대 50
};

export type HistoryResponse = {
  logs: WorkLog[];
  notFoundReports: NotFoundReport[];
  totalCount: number;
  page: number;
  pageSize: number;
};

export interface FieldOpsDriverApi {
  getHome(): Promise<DriverHomeResponse>;
  startSession(req: StartSessionRequest): Promise<{ ok: boolean; session?: WorkSession; reason?: string }>;
  endSession(): Promise<{ ok: boolean; reason?: string }>;
  getRoute(gps?: MapCoordinate | null): Promise<RoutePlan | null>;
  skipStop(req: SkipStopRequest): Promise<{ ok: boolean; plan?: RoutePlan; reason?: string }>;
  completeStop(stopId: string): Promise<{ ok: boolean; plan?: RoutePlan; reason?: string }>;
  reportNotFound(req: NotFoundReportRequest): Promise<{ ok: boolean; report?: NotFoundReport; reason?: string }>;
  submitScan(req: QrScanRequest): Promise<{ ok: boolean; status: 'confirmed' | 'processing' | 'failed'; log?: WorkLog; message: string }>;
  getHistory(query: HistoryQuery): Promise<{ ok: boolean; data?: HistoryResponse; reason?: string }>;
}

// Input constraint validators matching Appendix B.4 API 제약 메모(안)
export const SKIP_REASON_MAX = 200;
export const FAULT_MEMO_MAX = 200;
export const NOT_FOUND_MEMO_MIN = 5;
export const NOT_FOUND_MEMO_MAX = 300;
export const HISTORY_PAGE_DEFAULT = 20;
export const HISTORY_PAGE_MAX = 50;

export function validateSkipReason(reason: string): { ok: true; value: string } | { ok: false; error: string } {
  const trimmed = reason.trim();
  if (!trimmed) return { ok: false, error: '건너뛰기 사유를 입력해 주세요.' };
  if (trimmed.length > SKIP_REASON_MAX) {
    return { ok: false, error: `건너뛰기 사유는 최대 ${SKIP_REASON_MAX}자까지 입력할 수 있어요.` };
  }
  return { ok: true, value: trimmed };
}

export function validateFaultMemo(memo: string): { ok: true; value: string } | { ok: false; error: string } {
  const trimmed = memo.trim();
  if (!trimmed) return { ok: false, error: '발견한 고장 내용을 입력해 주세요.' };
  if (trimmed.length > FAULT_MEMO_MAX) {
    return { ok: false, error: `고장 내용은 최대 ${FAULT_MEMO_MAX}자까지 입력할 수 있어요.` };
  }
  return { ok: true, value: trimmed };
}

export function validateNotFoundMemo(memo: string): { ok: true; value: string } | { ok: false; error: string } {
  const trimmed = memo.trim();
  if (trimmed.length < NOT_FOUND_MEMO_MIN) {
    return { ok: false, error: `미발견 메모는 최소 ${NOT_FOUND_MEMO_MIN}자 이상 입력해 주세요.` };
  }
  if (trimmed.length > NOT_FOUND_MEMO_MAX) {
    return { ok: false, error: `미발견 메모는 최대 ${NOT_FOUND_MEMO_MAX}자까지 입력할 수 있어요.` };
  }
  return { ok: true, value: trimmed };
}

export function validateDateRange(
  startDate: string,
  endDate: string,
): { ok: true; startMs: number; endMs: number } | { ok: false; error: string } {
  const datePattern = /^(\d{4})-(\d{2})-(\d{2})$/;
  const startMatch = datePattern.exec(startDate.trim());
  const endMatch = datePattern.exec(endDate.trim());
  if (!startMatch || !endMatch) {
    return { ok: false, error: '날짜는 YYYY-MM-DD 형식으로 입력해 주세요.' };
  }
  const parseExact = (m: RegExpExecArray, endOfDay: boolean) => {
    const y = Number(m[1]);
    const mo = Number(m[2]);
    const d = Number(m[3]);
    const dt = endOfDay ? new Date(y, mo - 1, d, 23, 59, 59, 999) : new Date(y, mo - 1, d, 0, 0, 0, 0);
    if (
      Number.isNaN(dt.getTime()) ||
      dt.getFullYear() !== y ||
      dt.getMonth() !== mo - 1 ||
      dt.getDate() !== d
    ) {
      return null;
    }
    return dt;
  };
  const start = parseExact(startMatch, false);
  const end = parseExact(endMatch, true);
  if (!start || !end) {
    return { ok: false, error: '올바른 날짜를 입력해 주세요.' };
  }
  if (start.getTime() > end.getTime()) {
    return { ok: false, error: '조회 시작일이 종료일보다 늦습니다. 올바른 조회 기간을 입력해 주세요.' };
  }
  return { ok: true, startMs: start.getTime(), endMs: end.getTime() };
}
