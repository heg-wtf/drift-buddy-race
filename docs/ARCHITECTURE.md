# Architecture

## 개요

Drift Buddy Race는 React Three Fiber 기반 브라우저 3D 레이싱 게임이다. 렌더링과
게임 로직은 전부 클라이언트에서 실행되고, 서버(Supabase)는 리더보드 저장에만 쓴다.

## 트랙 시스템

트랙은 데이터다. `src/components/game/tracks/` 아래 트랙당 한 파일이며, 각 파일은
`TrackConfiguration` 하나를 export한다.

```
TrackConfiguration
├── definition       identifier, displayName, 제어점, 도로 폭, 샘플 수,
│                    barrierStyle, architecturalStyle
├── environment      grassIsland, oceanLayers, mountains, sky, lighting
└── objectPositions  랜드마크, 관중석, 광고판, 카메라맨 배치
```

`trackRegistry.ts`가 이들을 Map으로 묶고, `RacingGame`이 선택된 트랙으로부터
곡선과 경계를 계산해 `TrackContext`로 내려보낸다.

```
selectedTrack
  → getTrackConfiguration(identifier)
  → buildTrackPath(controlPoints)          CatmullRomCurve3, closed, centripetal
  → buildTrackBounds(path, width, count)   inner/outer/center 포인트 배열
  → TrackContext.Provider
```

경계 포인트는 도로 메시, 배리어 리본, 벽 충돌 판정, 오브젝트 배치 안전 검증에
공통으로 쓰인다.

### 트랙별 분기는 데이터로 표현한다

컴포넌트에 `identifier === "..."` 비교를 넣지 않는다. 트랙마다 달라지는 것은
설정 필드로 표현한다.

| 필드                               | 효과                                             |
| ---------------------------------- | ------------------------------------------------ |
| `definition.architecturalStyle`    | 도로변 건물의 색 팔레트와 지붕 형태              |
| `definition.barrierStyle`          | 배리어 색/높이                                   |
| `mountains[].variant`              | `"fuji"`면 전용 화산 실루엣 (분화구, 용암, 연기) |
| `environment.sky.inclination`      | 0.1 미만이면 야간 — 별, 달, 달빛을 렌더          |
| `objectPositions.landmarks[].type` | 렌더할 랜드마크 종류                             |

## 렌더링 파이프라인

```
Canvas (R3F)
├── FollowCamera            pose ref를 매 프레임 읽어 3인칭 추적
├── PlayerPoseBridge        엔진음(매 프레임) + HUD state(50ms 스로틀)
├── sceneryElement          useMemo 고정 — 트랙이 바뀔 때만 재조정
│   ├── Sky / Stars / 달
│   ├── ambient + directional(그림자) + hemisphere 조명
│   ├── Track               도로 트라이앵글 스트립, 배리어 리본, 산, 바다, 가로등
│   │   └── TrackObjects    건물, 랜드마크, 광고판, 나무
│   ├── TrackSpectators     관중 InstancedMesh
│   └── SkidMarks           2000 세그먼트 링 버퍼 + 커스텀 셰이더
├── Car                     플레이어 차량
└── GhostCar                베스트 랩 리플레이 (조건부)

HTML 오버레이 (Canvas 밖)
├── GameHUD      속도, 랩, 부스트
├── Minimap      SVG
└── Leaderboard  시작 화면 / 완주 화면
```

## 데이터 흐름 — 매 프레임 값은 state가 아니다

이것이 이 코드베이스의 가장 중요한 제약이다.

```
Car.useFrame
  → onUpdate(position, rotation, speed, progress)
  → playerPose.current 갱신          (리렌더 없음)
  → 고스트 샘플링 (100ms 간격, ref)
  → advanceLapTracker(...)           순수 함수, 랩 이벤트만 반환
      └── 랩 완주/시작 시에만 setState

FollowCamera.useFrame       → playerPose.current 직접 읽기 (프레임 정확)
PlayerPoseBridge.useFrame   → 엔진음 매 프레임 / HUD state 50ms마다
```

pose를 state로 올리면 `RacingGame`이 초당 60회 리렌더되고, 그때마다 Canvas
서브트리 전체(TrackObjects의 메시 수백 개 포함)가 R3F 재조정을 거친다. 그래서
정적 씬은 `useMemo`로 고정하고, `handlePlayerUpdate`가 읽는 값은 전부 ref로 둔다.
ref로 두지 않으면 콜백 identity가 바뀌어 씬 메모가 무효화된다.

## 차량 물리

커스텀 아케이드 물리. 상수와 헬퍼는 `carPhysics.ts`에 순수 함수로 분리되어 있다.

**프레임레이트 정규화가 핵심이다.** `frameScale = delta * 60`을 기준 배율로 삼는다.

| 항목      | 처리                                              |
| --------- | ------------------------------------------------- |
| 가속      | `velocity += ACCELERATION * multiplier * delta`   |
| 마찰      | `velocity *= FRICTION_PER_FRAME ** frameScale`    |
| 위치 적분 | `position += direction * velocity * frameScale`   |
| 넉백 감쇠 | `*= KNOCKBACK_DECAY_PER_FRAME ** frameScale`      |
| 조향      | `rotation += TURN_SPEED * delta * sign * DAMPING` |

60fps에서 `frameScale === 1`이므로 기존 필감이 그대로 보존되고, 30~144fps가 순항
약 70 u/s로 수렴한다. 감쇠에 곱셈이 아니라 거듭제곱을 쓰는 이유는 프레임 분할에
대한 불변성이다 — 두 프레임에 걸친 감쇠가 한 프레임 감쇠와 같아야 한다.

정규화 이전에는 위치 적분에 `delta`가 없어(`position += velocity`) 초당 이동
거리가 주사율에 비례했다. 순항 속도가 30fps 35 u/s, 120fps 99 u/s로 벌어져
Monaco 랩타임이 38.9s에서 12.2s까지 갈렸다. `src/test/carPhysics.test.ts`가
이 회귀를 감지한다.

충돌은 트랙 경계 기반이다. `checkWallCollision`이 `centerPoints`를 선형 탐색해
최근접 지점을 찾고 inner/outer 포인트와의 거리로 판정한 뒤 법선 방향 넉백을 준다.

## 랩 감지

`lapTracker.ts`의 순수 상태 기계가 담당한다. 진행도(0~1)가 `> 0.85`에서
`< 0.15`로 넘어가면 결승선 통과다. 넓은 데드밴드는 프레임 지터와 후진 통과를
모두 걸러낸다.

차량은 `t = 0.995`, 즉 결승선 **뒤**에서 스폰된다. 따라서 **첫 통과는 랩 1의
시작이지 완주가 아니다.** 이걸 틀리면 랩을 하나 잃거나 첫 랩을 카운트다운
시점부터 재게 된다. `src/test/lapTracker.test.ts`가 이 규칙을 고정한다.

## 성능 기법

| 기법                     | 적용 위치                              |
| ------------------------ | -------------------------------------- |
| ref 기반 pose 전달       | 매 프레임 리렌더 제거 (위 참고)        |
| 정적 씬 useMemo          | HUD 갱신이 씬을 재조정하지 않도록      |
| InstancedMesh            | 관중, 나무, 광고판, 카메라맨, 센터라인 |
| BufferGeometry 직접 구성 | 도로 트라이앵글 스트립, 배리어 리본    |
| 라운드로빈 애니메이션    | 관중 — 프레임당 1/6만 갱신             |
| 링 버퍼 + 사전 할당      | 스키드마크 2000 세그먼트, 파티클       |
| Canvas 텍스처 캐싱       | 스폰서 로고, 차량 번호, 건물 파사드    |
| DPR 제한                 | `dpr={[1, 1.5]}`                       |
| Adaptive performance     | `performance={{ min: 0.5 }}`           |
| Shadow map 축소          | 1024×1024                              |
| 가로등 pointLight 미사용 | 발광 머티리얼 + 바닥 원판으로 대체     |

### 남은 성능 과제

- **건물과 호텔이 인스턴싱되지 않는다.** 호텔 1채가 창문 격자 때문에 150+ draw
  call을 낸다. 건물은 트랙 전체에 걸쳐 생성되며 동당 7~9 draw call이다. 초기
  draw call 수가 현재 가장 큰 병목이다.
- **Three.js 리소스를 해제하지 않는다.** 게임 코드에 `.dispose()` 호출이 없다.
  시작 화면에서 트랙을 바꿀 때마다 지오메트리/텍스처/InstancedMesh가 재생성되고
  이전 것은 GPU에 남는다.

## 프로시저럴 생성

시드 기반 의사난수 `seededRandom(seed)`로 결정론적으로 생성한다. 건물 파사드
(창문 색, 커튼, 셔터, 에어컨, 화분), 나무/광고판 배치, 관중 체형/의상 색이 대상이다.
Canvas 2D API로 텍스처를 동적 생성하고 파라미터 조합을 키로 캐싱한다.

`SkidMarks`와 `Grandstand`는 `Math.random()`을 쓰므로 결정론적이지 않다. 전자는
순수 시각 지터라 무해하지만, 후자는 `seededRandom`으로 통일할 여지가 있다.

오브젝트 배치는 `isPositionSafe` / `isSafeFromDistantTrack`로 코스 침범을 검증한다.
단, 이 검증은 절차적으로 배치되는 오브젝트(건물, 나무, 광고판)에만 적용되고,
`objectPositions.landmarks`로 손수 지정한 좌표는 검증하지 않는다.

## 사운드

`SoundEngine.ts`가 Web Audio API를 감싼 싱글턴이다. 엔진음은 MP3 루프를 로드해
`playbackRate`로 피치를 조절하고(0.6 idle → 2.5 최대), 충돌/카운트다운/파괴음은
오실레이터로 합성한다. 브라우저 자동재생 정책 때문에 첫 사용자 입력에서
`AudioContext`를 resume한다. 기본 볼륨은 0(음소거)이다.

## 리더보드

```
public.leaderboard
  id, name, best_lap_time, total_laps, track_id, created_at
```

RLS로 익명 SELECT/INSERT를 허용한다. `track_id`로 트랙별 순위를 조회한다
(`(track_id, best_lap_time)` 인덱스).

**신뢰 경계가 없다.** 랩 타임을 클라이언트가 계산하고 서버가 재현할 방법이 없어
위조 가능하다. CHECK 제약은 물리적으로 불가능한 값(음수, 0, 비현실적 하한)만
차단한다. 실질적 해결에는 서버 측 랩 검증이 필요하고, 이는 현재 클라이언트 전용
구조를 바꿔야 한다.

`src/integrations/supabase/types.ts`는 이 게임이 쓰는 테이블만 담은 축소판이다.
Supabase 프로젝트를 다른 애플리케이션과 공유하므로 필터 없이 재생성하면 무관한
테이블 수십 개가 유입된다. 스키마 변경 시 마이그레이션과 함께 수동으로 맞춘다.
