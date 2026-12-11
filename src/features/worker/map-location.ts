import {
  Accuracy,
  getCurrentPositionAsync,
  getForegroundPermissionsAsync,
  hasServicesEnabledAsync,
  requestForegroundPermissionsAsync,
} from 'expo-location';
import { Platform } from 'react-native';
import type { MapCoordinate } from './map-camera';

export type LocationIssue = { message: string; canOpenSettings?: boolean };
export type LocationResult = { coordinate: MapCoordinate } | { issue: LocationIssue };

const timeoutMs = 10_000;
const unavailable: LocationResult = { issue: { message: 'GPS 신호를 확인하지 못했어요. 마지막 QR 위치 또는 수동 선택을 사용하세요.' } };

function located({ latitude, longitude }: MapCoordinate): LocationResult {
  return Number.isFinite(latitude) && Number.isFinite(longitude) ? { coordinate: { latitude, longitude } } : unavailable;
}

function readBrowserLocation(): Promise<LocationResult> {
  if (typeof navigator === 'undefined' || !navigator.geolocation) {
    return Promise.resolve({ issue: { message: '브라우저 위치 정보를 사용할 수 없어요. 대여소를 직접 선택해 주세요.' } });
  }

  return new Promise((resolve) => {
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => resolve(located(coords)),
      (error) =>
        resolve(
          error.code === error.PERMISSION_DENIED
            ? { issue: { message: '위치 접근 권한이 거부되어 있어요. 대여소 수동 선택을 사용할 수 있어요.' } }
            : unavailable,
        ),
      { enableHighAccuracy: true, maximumAge: 0, timeout: timeoutMs },
    );
  });
}

export async function readMapLocation(): Promise<LocationResult> {
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    if (Platform.OS === 'web') return await readBrowserLocation();

    const current = await getForegroundPermissionsAsync();
    const permission = !current.granted && current.canAskAgain ? await requestForegroundPermissionsAsync() : current;
    if (!permission.granted) {
      return {
        issue: {
          message: '경로 계산과 도착 확인을 위해 위치 권한을 허용해 주세요.',
          canOpenSettings: !permission.canAskAgain,
        },
      };
    }
    if (!(await hasServicesEnabledAsync())) {
      return { issue: { message: '기기에서 위치 서비스를 켠 뒤 다시 시도해 주세요.' } };
    }

    const result = await Promise.race([
      getCurrentPositionAsync({ accuracy: Accuracy.High, timeInterval: 0, mayShowUserSettingsDialog: false }),
      new Promise<null>((resolve) => {
        timeout = setTimeout(() => resolve(null), timeoutMs);
      }),
    ]);
    return result ? located(result.coords) : unavailable;
  } catch {
    return unavailable;
  } finally {
    clearTimeout(timeout);
  }
}

export function distanceMeters(a: MapCoordinate, b: MapCoordinate): number {
  const R = 6_371_000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(b.latitude - a.latitude);
  const dLon = toRad(b.longitude - a.longitude);
  const lat1 = toRad(a.latitude);
  const lat2 = toRad(b.latitude);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
