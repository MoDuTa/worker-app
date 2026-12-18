import { router, Stack, useLocalSearchParams } from 'expo-router';
import type { ComponentType } from 'react';
import {
  CenterDetailScreen,
  DriverProfileScreen,
  NotificationsScreen,
  StationDetailScreen,
  StationSearchScreen,
  WorkLogDetailScreen,
} from '@/features/worker/details';
import { DriverLoginScreen } from '@/features/worker/login';
import { useWorker } from '@/features/worker/session';
import type { WorkerScreen } from '@/features/worker/types';
import { HomeButton, Page, TextLine } from '@/features/worker/ui';

function LoginWrapper() {
  return <DriverLoginScreen onDone={() => router.dismissTo('/')} />;
}

const routes: Record<WorkerScreen, { title: string; component: ComponentType<{ id?: string }> }> = {
  login: { title: '기사 로그인', component: LoginWrapper },
  station: { title: '대여소 상세', component: StationDetailScreen },
  center: { title: '소속 센터', component: CenterDetailScreen },
  search: { title: '대여소 검색', component: StationSearchScreen },
  notifications: { title: '동선 변경 · 알림', component: NotificationsScreen },
  log: { title: '작업 기록 상세', component: WorkLogDetailScreen },
  profile: { title: '내 정보', component: DriverProfileScreen },
};

export default function WorkerRoute() {
  const { screen, id } = useLocalSearchParams<{ screen: string; id?: string }>();
  const { ready } = useWorker();
  const route =
    screen && Object.prototype.hasOwnProperty.call(routes, screen)
      ? routes[screen as WorkerScreen]
      : undefined;

  if (!route) {
    return (
      <Page title="화면을 찾을 수 없어요">
        <HomeButton />
      </Page>
    );
  }

  const Component = route.component;

  return (
    <>
      <Stack.Screen options={{ title: route.title }} />
      {!ready ? (
        <Page title="정보를 불러오는 중">
          <TextLine kind="muted">잠시만 기다려 주세요.</TextLine>
        </Page>
      ) : (
        <Component key={`${screen}:${id ?? ''}`} id={id} />
      )}
    </>
  );
}
