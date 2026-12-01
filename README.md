# 🚲 모두타 | 재배치 배송팀 앱

모두타의 공공자전거 재배치 업무를 맡은 배송팀 기사용 앱입니다.
기사는 관리자가 지시한 작업을 확인하고, 자전거가 많은 대여소에서 부족한 대여소로 자전거를 옮기거나 고장 자전거를 회수합니다.

> **개발 상태 · 기획 단계**  
> 2026년 11월 25일 기준, 배송팀 앱(D-1~D-3)과 관리자 웹의 배송팀 계정 발급·재배치 작업 지시(A-2·A-3)는 1차 MVP 범위에서 제외했습니다.

## 기획한 기능

| 구분 | 기능 | 기사가 하는 일 |
| --- | --- | --- |
| D-1 | 배송팀 로그인 | 관리자가 발급한 배송팀 계정으로 로그인합니다. |
| D-2 | 재배치 작업 수행 | 관리자가 지시한 작업을 확인하고 대여소 사이에서 자전거를 옮깁니다. |
| D-3 | 고장 자전거 회수 | 회수 대상 자전거를 확인하고 현장에서 수거합니다. |

## 관리자 웹과의 연결

관리자는 `admin-web`에서 배송팀 계정을 발급하고 재배치 작업을 지시합니다.
기사는 `worker-app`에서 해당 지시를 확인하고 현장 작업을 수행합니다.

## 관련 문서

- [모두타 유스케이스 흐름도 · Miro](https://miro.com/app/board/uXjVEOZogjk=/?moveToWidget=3458764691505449274)
- [관리자 웹 저장소](https://github.com/MoDuTa/admin-web)
- [팀 GitHub 협업 규칙](https://github.com/MoDuTa/.github/blob/0f73a1af1716771f4b8ea62055ce777ae361db1b/CONTRIBUTING.md)

## 협업과 검증

Node.js 22에서 의존성을 설치하고 Expo 개발 서버를 실행합니다.

```sh
npm ci
npm start
```

플랫폼별 실행 명령은 `npm run android`, `npm run ios`, `npm run web`입니다. iOS 시뮬레이터는 macOS에서 실행할 수 있습니다. 화면 소스는 `src/app/`에 있습니다.

PR을 올리기 전에 CI와 같은 검사를 실행합니다.

```sh
npm run lint
npx --no-install tsc --noEmit
npx --no-install expo export --platform all
```

이 변경의 기준은 [공통 협업 규칙 개정본](https://github.com/MoDuTa/.github/blob/0f73a1af1716771f4b8ea62055ce777ae361db1b/CONTRIBUTING.md)입니다

- 작업 브랜치 예시: `feat/rental`, `fix/12-return-status`. WBS 번호는 필수가 아닙니다
- PR 제목 예시: `feat: 대여 기능 추가`, `fix(auth): 만료 처리 수정`
- 작업 중 커밋 메시지는 강제 검사하지 않으며, Squash 최종 커밋에는 PR 제목을 사용합니다
- 이슈는 PR 본문에서 연결하고, WBS·Jira 링크는 필요한 경우 참고 정보로 적습니다

### 규칙 전환 순서

[공통 규칙 PR #1](https://github.com/MoDuTa/.github/pull/1)을 먼저 승인·머지한 다음 이 저장소의 전환 PR을 반영합니다

공통 문서가 아직 머지되지 않은 검토 단계에서도 위 개정본을 기준으로 합니다. 기존 공통 문서의 WBS 필수·대괄호 PR 제목·중간 커밋 형식 강제 안내 대신, 이 절의 새 규칙을 적용합니다. 전환 PR이 반영되지 않은 다른 브랜치의 검사는 자동으로 바뀌지 않습니다
