import { Tabs } from 'expo-router';
import { PlatformPressable } from 'expo-router/react-navigation';
import { StyleSheet, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { DriverLoginScreen } from '@/features/worker/login';
import { useWorker } from '@/features/worker/session';
import { font } from '@/features/worker/typography';
import { color, Copy, Icon, Page, TextLine, type IconName } from '@/features/worker/ui';

// 핵심 하단 탭 4개 유지 — 홈 / 동선(버스 노선도) / QR / 이력
const tabs: { name: string; title: string; glyph: IconName }[] = [
  { name: 'index', title: '홈', glyph: 'bike' },
  { name: 'map', title: '동선', glyph: 'pin' },
  { name: 'qr', title: 'QR', glyph: 'scan' },
  { name: 'history', title: '이력', glyph: 'clock' },
];

export default function TabsLayout() {
  const { state, ready, driver } = useWorker();
  const { bottom } = useSafeAreaInsets();
  const { fontScale } = useWindowDimensions();
  const height = 62 + bottom + Math.max(0, fontScale - 1) * 18;

  if (!ready) {
    return (
      <Page title="세션을 확인하는 중" tab>
        <TextLine kind="muted">저장된 기사 계정과 업무 세션을 복원하고 있어요.</TextLine>
      </Page>
    );
  }

  if (!driver || !state.onboardingCompleted) {
    return <DriverLoginScreen />;
  }

  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarButton: (props) => (
          <PlatformPressable
            {...props}
            pressOpacity={1}
            android_ripple={{ color: 'rgba(8, 100, 84, 0.06)', borderless: false }}
          />
        ),
        tabBarActiveTintColor: color.accent,
        tabBarInactiveTintColor: color.muted,
        tabBarStyle: [styles.tabBar, { height }],
        tabBarIconStyle: styles.iconSlot,
        tabBarLabel: ({ focused, color: tint, position, children }) => (
          <Copy
            style={[
              styles.label,
              { color: tint },
              focused && styles.labelActive,
              position === 'beside-icon' ? styles.labelBeside : styles.labelBelow,
            ]}>
            {children}
          </Copy>
        ),
      }}>
      {tabs.map(({ name, title, glyph }) => (
        <Tabs.Screen
          key={name}
          name={name}
          options={{
            title,
            tabBarIcon: ({ focused }) => (
              <View aria-hidden style={[styles.iconPill, focused && styles.iconPillActive]}>
                <Icon name={glyph} tint={focused ? color.accent : color.muted} size={22} />
              </View>
            ),
          }}
        />
      ))}
    </Tabs>
  );
}

const styles = StyleSheet.create({
  tabBar: { backgroundColor: color.white, borderTopColor: color.line },
  iconSlot: { width: 48, height: 28 },
  iconPill: { width: 48, height: 28, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  iconPillActive: { backgroundColor: color.soft },
  label: {
    fontFamily: font.semibold,
    fontSize: 12,
    lineHeight: 17,
    letterSpacing: -0.12,
    textAlign: 'center',
    flexShrink: 1,
  },
  labelActive: { fontFamily: font.bold },
  labelBelow: { marginTop: 3 },
  labelBeside: { marginStart: 6 },
});
