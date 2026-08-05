# Drift Buddy Race

브라우저에서 바로 플레이하는 3D 레이싱 게임. 세 개의 서킷에서 자신의 베스트 랩
고스트와 경쟁한다.

배포: https://racing-game.heg.wtf

## 게임 특징

- 서킷 3종 — 각 트랙마다 지형, 조명, 랜드마크, 건축 양식이 다르다
- 타임 어택 — AI 상대는 없고, 자신의 베스트 랩 고스트가 상대다
- 랩당 1회 부스트 (2초)
- 실시간 미니맵, 속도계, 랩 타임
- 트랙별 리더보드 (Supabase)
- 엔진 사운드 (Web Audio API)

### 수록 트랙

| 표시명             | identifier            | 특징                       |
| ------------------ | --------------------- | -------------------------- |
| Havana Park        | `istanbul-park`       | 다중 에이펙스 코너, 고저차 |
| Amalfi Coast       | `monaco-city-circuit` | 좁은 해안 시가지           |
| Tokyo City Circuit | `tokyo-city-circuit`  | 네온 야간 시가지, 후지산   |

> `identifier`는 데이터 키다. `leaderboard.track_id`와 localStorage 고스트 키
> (`drift-buddy-ghost-<identifier>`)에 저장되므로 변경하면 기존 기록이 고아가 된다.
> 표시 이름을 바꿀 때는 `displayName`만 수정한다. 파일명은 `identifier`와 일치시킨다.

## 조작법

| 키    | 동작              |
| ----- | ----------------- |
| W / ↑ | 가속              |
| S / ↓ | 후진              |
| A / ← | 좌회전            |
| D / → | 우회전            |
| Space | 부스트 (랩당 1회) |
| R     | 재시작            |

## 기술 스택

- **런타임**: Vite + React 18 + TypeScript
- **3D 렌더링**: Three.js r160 + React Three Fiber 8 + Drei
- **UI**: shadcn/ui + Tailwind CSS + Radix UI
- **사운드**: Web Audio API
- **리더보드**: Supabase (Database + RLS)
- **배포**: GitHub Pages
- **상태 관리**: React hooks. 물리 값은 ref로 전달한다 (아래 참고)

## 설치 및 실행

```bash
make install     # 의존성 설치
make server      # 개발 서버 (http://localhost:8080)
make build       # 프로덕션 빌드
make check       # format 검사 + lint + typecheck + test
```

`make help`로 전체 타겟을 볼 수 있다. npm 스크립트를 직접 쓸 수도 있다.

### 타입체크에 관한 주의

`tsconfig.json`은 `"files": []` + project references 구조라 **`tsc --noEmit`은
아무 파일도 검사하지 않는다.** 반드시 `npm run typecheck`(= `tsc -b`)를 사용한다.
`vite build`는 swc를 쓰므로 타입 검증을 하지 않는다. CI가 이 게이트를 강제한다.

## 프로젝트 구조

```
src/components/game/
├── RacingGame.tsx     메인 루프, Canvas, 게임 상태, 시작 화면
├── Car.tsx            플레이어 차량 — 물리, 차체 지오메트리, 파티클
├── carPhysics.ts      물리 상수 + 프레임레이트 정규화 헬퍼 (순수)
├── lapTracker.ts      랩 감지 상태 기계 (순수)
├── Track.tsx          도로/배리어 지오메트리, 산, 바다, 가로등
├── TrackObjects.tsx   건물, 랜드마크, 광고판, 나무
├── Spectators.tsx     관중 인스턴싱 + 애니메이션
├── Grandstand.tsx     출발선 관중석
├── SkidMarks.tsx      스키드마크 링 버퍼 + 커스텀 셰이더
├── GhostCar.tsx       베스트 랩 리플레이 + localStorage 저장
├── Minimap.tsx        SVG 미니맵
├── GameHUD.tsx        속도계, 랩, 부스트 표시
├── Leaderboard.tsx    순위 조회 및 기록 제출
├── SoundEngine.ts     Web Audio 엔진음/효과음
└── tracks/            트랙 데이터 정의 (트랙당 1파일) + 레지스트리/컨텍스트
```

## 아키텍처 노트

자세한 내용은 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) 참고.

두 가지는 수정 전에 반드시 알아야 한다.

**1. 물리는 60fps 기준으로 정규화되어 있다.** 프레임당 갱신량은 모두
`frameScale = delta * 60`으로 스케일되고, 감쇠는 `factor ** frameScale`로 계산한다.
이 정규화 이전에는 위치 적분에 `delta`가 없어 초당 이동 거리가 주사율에 비례했고,
120Hz 화면이 60Hz보다 랩타임이 약 55% 빨랐다. `carPhysics.ts`의 테스트가 이를 고정한다.

**2. 매 프레임 값은 React state로 올리지 않는다.** 차량 pose는 ref로 발행한다.
카메라는 ref를 직접 읽고, HTML 오버레이(HUD/미니맵)는 `PlayerPoseBridge`가 50ms마다
state로 올린다. state로 올리면 Canvas 서브트리 전체가 초당 60회 재조정된다.

## 알려진 한계

- **리더보드 기록은 신뢰할 수 없다.** 랩 타임을 브라우저가 계산하고 RLS가 익명
  INSERT를 허용하므로 위조가 가능하다. DB 제약은 물리적으로 불가능한 값만 막는다.
  서버 측 검증은 현재 클라이언트 전용 구조에서는 불가능하다.
- 기존 리더보드 기록 일부는 위 프레임레이트 정규화 이전에 고주사율 기기에서
  세워진 것이라 현재 물리로는 경쟁하기 어렵다.

## 라이선스

Private
