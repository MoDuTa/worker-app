import { useCameraPermissions } from 'expo-camera';
import { getForegroundPermissionsAsync, requestForegroundPermissionsAsync } from 'expo-location';
import { useEffect, useState } from 'react';
import { Platform, StyleSheet, Switch, TouchableOpacity, View } from 'react-native';
import { centerFor, driverAccounts } from './mock-data';
import { useWorker } from './session';
import { MAX_TRUCK_CAPACITY } from './types';
import { type } from './typography';
import { Button, Card, Chip, color, Copy, Field, Icon, InfoRow, Page, Surface, TextLine } from './ui';

export function DriverLoginScreen({ onDone }: { onDone?: () => void }) {
  const { state, driver, center, login, completeOnboarding } = useWorker();
  const [loginId, setLoginId] = useState('driver01');
  const [password, setPassword] = useState('1234');
  const [rememberMe, setRememberMe] = useState(true);
  const [error, setError] = useState('');
  const [showDemoAccounts, setShowDemoAccounts] = useState(false);
  const [cameraPermission, requestCameraPermission] = useCameraPermissions();
  const [locationGranted, setLocationGranted] = useState<boolean | null>(null);
  const [requestingLocation, setRequestingLocation] = useState(false);

  const step: 'auth' | 'setup' = driver ? 'setup' : 'auth';

  useEffect(() => {
    if (step !== 'setup' || Platform.OS === 'web') return;
    void getForegroundPermissionsAsync()
      .then((res) => setLocationGranted(res.granted))
      .catch(() => setLocationGranted(false));
  }, [step]);

  function handleLogin() {
    if (!loginId.trim() || !password) {
      setError('기사 계정과 비밀번호를 모두 입력해 주세요.');
      return;
    }
    const result = login(loginId, password, rememberMe);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setError('');
  }

  async function handleRequestLocation() {
    if (Platform.OS === 'web') {
      setLocationGranted(true);
      return;
    }
    setRequestingLocation(true);
    try {
      const res = await requestForegroundPermissionsAsync();
      setLocationGranted(res.granted);
    } catch {
      setLocationGranted(false);
    } finally {
      setRequestingLocation(false);
    }
  }

  function finishSetup() {
    completeOnboarding();
    onDone?.();
  }

  if (step === 'setup' && driver) {
    const normalCount = state.load.normalBikes.length;
    const faultCount = state.load.faultBikes.length;
    const cameraGranted = !!cameraPermission?.granted;

    return (
      <Page
        title="소속 센터 및 권한 확인"
        subtitle="현장 업무 시작 전 소속 권역과 권한 상태를 확인해 주세요."
        footer={<Button title="현장 업무 화면으로 이동" icon="check" onPress={finishSetup} />}>
        <Surface>
          <View style={styles.rowBetween}>
            <Chip>{center.code}</Chip>
            <Copy style={styles.badgeCode}>기사번호 {driver.badgeCode}</Copy>
          </View>
          <TextLine kind="heading">{driver.name} 기사님 · {center.name}</TextLine>
          <InfoRow label="센터 주소" value={center.address} />
          <InfoRow label="담당 자치구" value={center.regions.join(' · ')} />
          <InfoRow label="센터 등록 기사" value={`${center.registeredDrivers}명 (업무 중 ${center.activeDrivers}명)`} />
          <InfoRow label="트럭 최대 적재량" value={`${MAX_TRUCK_CAPACITY}대 고정 (별도 차량 매칭 없음)`} />
        </Surface>

        <Surface>
          <View style={styles.rowBetween}>
            <TextLine kind="heading">세션 및 적재 상태 복원</TextLine>
            <Chip tone={state.session?.active ? 'green' : 'plain'}>
              {state.session?.active ? '진행 세션 복원됨' : '대기 상태'}
            </Chip>
          </View>
          <InfoRow label="현재 적재량" value={`정상 ${normalCount}대 · 고장 ${faultCount}대 / ${MAX_TRUCK_CAPACITY}대`} />
          <TextLine kind="muted">
            앱을 다시 열어도 활성 업무 세션과 실제 트럭 적재 상태가 그대로 복원됩니다.
          </TextLine>
        </Surface>

        <Surface>
          <TextLine kind="heading">현장 필수 권한</TextLine>
          <View style={styles.permissionRow}>
            <View style={styles.permissionIcon}>
              <Icon name="scan" size={20} tint={cameraGranted ? color.accent : color.muted} />
            </View>
            <View style={styles.permissionCopy}>
              <Copy style={styles.permissionTitle}>카메라 권한 (QR 연속 스캔)</Copy>
              <Copy style={styles.permissionDesc}>
                {cameraGranted ? '허용됨 · QR 연속 인식을 사용할 수 있어요.' : '미허용 · 거부 시 자전거 번호 수동 입력 가능'}
              </Copy>
            </View>
            <Button
              title={cameraGranted ? '허용됨' : '허용'}
              secondary={cameraGranted}
              disabled={cameraGranted}
              compact
              onPress={() => {
                void requestCameraPermission().catch(() => undefined);
              }}
            />
          </View>

          <View style={styles.divider} />

          <View style={styles.permissionRow}>
            <View style={styles.permissionIcon}>
              <Icon name="target" size={20} tint={locationGranted ? color.accent : color.muted} />
            </View>
            <View style={styles.permissionCopy}>
              <Copy style={styles.permissionTitle}>위치 권한 (GPS 경로·도착 후보)</Copy>
              <Copy style={styles.permissionDesc}>
                {locationGranted
                  ? '허용됨 · 기사 앱 GPS로 경로와 도착 후보를 계산해요.'
                  : '미허용 · GPS 누락 시 마지막 QR 위치/수동 선택 사용'}
              </Copy>
            </View>
            <Button
              title={locationGranted ? '허용됨' : '허용'}
              secondary={!!locationGranted}
              disabled={!!locationGranted}
              busy={requestingLocation}
              compact
              onPress={() => {
                void handleRequestLocation();
              }}
            />
          </View>
        </Surface>
      </Page>
    );
  }

  return (
    <Page title="모두타 기사 로그인" subtitle="소속 센터에 등록된 기사 계정으로 로그인해 주세요." tab>
      <View style={styles.brandBanner}>
        <View style={styles.brandIcon}>
          <Icon name="bike" size={24} tint={color.white} />
        </View>
        <View style={styles.brandCopy}>
          <Copy style={styles.brandTitle}>AI 공공자전거 현장 운영</Copy>
          <Copy style={styles.brandSub}>추천 동선 · 권장 작업량 · QR 연속 처리</Copy>
        </View>
      </View>

      <Field
        label="기사 계정"
        placeholder="예: driver01"
        value={loginId}
        autoCapitalize="none"
        autoCorrect={false}
        autoComplete="off"
        onChangeText={(value) => {
          setLoginId(value);
          setError('');
        }}
      />
      <Field
        label="비밀번호"
        placeholder="비밀번호 입력"
        value={password}
        secureTextEntry
        autoCapitalize="none"
        autoCorrect={false}
        autoComplete="off"
        returnKeyType="go"
        onChangeText={(value) => {
          setPassword(value);
          setError('');
        }}
        onSubmitEditing={handleLogin}
      />

      <View style={styles.rememberRow}>
        <View style={styles.rememberText}>
          <TextLine kind="body">자동 로그인 및 세션 복원</TextLine>
          <TextLine kind="muted">앱을 다시 실행해도 로그인과 활성 업무 세션을 유지해요.</TextLine>
        </View>
        <Switch
          accessibilityLabel="자동 로그인 및 세션 복원"
          value={rememberMe}
          onValueChange={setRememberMe}
          trackColor={{ false: color.line, true: color.accent }}
        />
      </View>

      {error ? (
        <View accessibilityLiveRegion="polite">
          <TextLine kind="danger">{error}</TextLine>
        </View>
      ) : null}

      <Button title="기사 로그인" icon="lock" onPress={handleLogin} />

      {/* Subtle collapsible demo account picker at bottom */}
      <TouchableOpacity
        activeOpacity={0.75}
        accessibilityRole="button"
        onPress={() => setShowDemoAccounts((v) => !v)}
        style={styles.demoToggle}>
        <Copy style={styles.demoToggleText}>
          {showDemoAccounts ? '체험 계정 선택 닫기 ▴' : '체험 계정으로 빠르게 입력 ▾'}
        </Copy>
      </TouchableOpacity>

      {showDemoAccounts ? (
        <Card>
          <TextLine kind="muted">테스트용 기사 계정을 선택해 자동 입력할 수 있어요. (비밀번호: 1234)</TextLine>
          <View style={styles.accountPills}>
            {driverAccounts.map((acc) => {
              const ctr = centerFor(acc.centerId);
              const selected = loginId.trim().toLowerCase() === acc.loginId;
              return (
                <TouchableOpacity
                  key={acc.id}
                  activeOpacity={0.78}
                  accessibilityRole="button"
                  accessibilityState={{ selected }}
                  onPress={() => {
                    setLoginId(acc.loginId);
                    setPassword(acc.password);
                    setError('');
                  }}
                  style={[styles.accountChip, selected && styles.accountChipActive]}>
                  <Copy style={[styles.accountChipName, selected && styles.accountChipNameActive]}>
                    {acc.name} · {ctr.code}
                  </Copy>
                  <Copy style={[styles.accountChipMeta, selected && styles.accountChipMetaActive]}>
                    {ctr.regions.join('·')} ({acc.loginId})
                  </Copy>
                </TouchableOpacity>
              );
            })}
          </View>
        </Card>
      ) : null}
    </Page>
  );
}

const styles = StyleSheet.create({
  brandBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 13,
    backgroundColor: color.accent,
    borderRadius: 18,
    padding: 16,
  },
  brandIcon: {
    width: 46,
    height: 46,
    borderRadius: 14,
    backgroundColor: '#FFFFFF24',
    alignItems: 'center',
    justifyContent: 'center',
  },
  brandCopy: { flex: 1, minWidth: 0, gap: 2 },
  brandTitle: { ...type.action, color: color.white },
  brandSub: { ...type.caption, color: '#D8EFE5' },
  accountPills: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 4 },
  accountChip: {
    flexGrow: 1,
    minWidth: 140,
    backgroundColor: color.white,
    borderWidth: 1,
    borderColor: color.line,
    borderRadius: 12,
    paddingHorizontal: 11,
    paddingVertical: 9,
    gap: 2,
  },
  accountChipActive: { backgroundColor: color.soft, borderColor: color.accent },
  accountChipName: { ...type.label, color: color.ink },
  accountChipNameActive: { color: color.accent },
  accountChipMeta: { ...type.caption, color: color.muted, fontSize: 12, lineHeight: 17 },
  accountChipMetaActive: { color: color.ink },
  rememberRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 6 },
  rememberText: { flex: 1, minWidth: 0 },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  badgeCode: { ...type.caption, color: color.muted, fontVariant: ['tabular-nums'] },
  permissionRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 4 },
  permissionIcon: {
    width: 40,
    height: 40,
    borderRadius: 12,
    backgroundColor: color.soft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  permissionCopy: { flex: 1, minWidth: 0, gap: 2 },
  permissionTitle: { ...type.label, color: color.ink },
  permissionDesc: { ...type.caption, color: color.muted },
  divider: { height: StyleSheet.hairlineWidth, backgroundColor: color.line },
  demoToggle: { alignSelf: 'center', paddingVertical: 8, paddingHorizontal: 12 },
  demoToggleText: { ...type.caption, color: color.muted },
});
