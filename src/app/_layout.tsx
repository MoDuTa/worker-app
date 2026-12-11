import '../global.css';

import { useFonts } from 'expo-font';
import { Stack } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { Image, StyleSheet, View } from 'react-native';
import { WorkerProvider } from '@/features/worker/session';
import { font } from '@/features/worker/typography';
import { color } from '@/features/worker/ui';

void SplashScreen.preventAutoHideAsync().catch(() => undefined);

export default function RootLayout() {
  const [loaded, error] = useFonts({
    [font.regular]: require('@/assets/fonts/Pretendard-Regular.otf'),
    [font.semibold]: require('@/assets/fonts/Pretendard-SemiBold.otf'),
    [font.bold]: require('@/assets/fonts/Pretendard-Bold.otf'),
  });

  useEffect(() => {
    if (loaded || error) void SplashScreen.hideAsync().catch(() => undefined);
  }, [loaded, error]);

  if (!loaded && !error) {
    return (
      <View style={styles.splash}>
        <Image source={require('@/assets/worker/moduta-github.png')} style={styles.splashLogo} resizeMode="contain" />
      </View>
    );
  }

  return (
    <WorkerProvider>
      <StatusBar style="dark" />
      <Stack
        screenOptions={{
          headerStyle: { backgroundColor: color.bg },
          headerTintColor: color.ink,
          headerTitleStyle: { fontFamily: font.semibold },
          headerShadowVisible: false,
          contentStyle: { backgroundColor: color.bg },
        }}>
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
        <Stack.Screen
          name="worker/[screen]"
          options={{ title: '모두타 기사', headerBackButtonDisplayMode: 'minimal' }}
        />
      </Stack>
    </WorkerProvider>
  );
}

const styles = StyleSheet.create({
  splash: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: '#086454' },
  splashLogo: { width: 144, height: 144, borderRadius: 32 },
});
