# Plan: 프로젝트 건강도 감사 및 정비

- date: 2026-08-05
- status: approved
- author: claude
- approved-by: ash84 ("일단 전체 다 진행해")

## 1. 목적 및 배경

전체 코드 정독(게임 코드 9,381줄) 결과 다음 문제를 확인했다.

1. **타입체크가 실행되지 않는다.** `tsconfig.json`이 `"files": []` + `references` 형태라 `tsc --noEmit`이 0개 파일을 검사한다. `npm run lint`는 eslint 전용이고 `npm run build`는 vite(swc)라 타입 검증 단계가 파이프라인 어디에도 없다. 실제 타입 에러 5건이 유출 중이다.
2. **관중석이 렌더되지 않는다.** `Spectators.tsx:78`에서 `grandstandConfigurations`를 빈 배열로 재선언해 TrackContext 값을 섀도잉한다. 좌석·관중·지붕·기둥 전부 미생성. 위 타입 에러 2건이 이 버그의 증거다.
3. **마이그레이션과 라이브 DB가 어긋난다.** 라이브 `public.leaderboard`에는 `track_id`가 있으나 로컬 마이그레이션과 `types.ts`에는 없다. 새 환경 부트스트랩 시 리더보드가 깨진다.
4. **리더보드 점수를 위조할 수 있다.** RLS가 `anon` INSERT를 `WITH CHECK (true)`로 허용하고 `best_lap_time`에 범위 제약이 없다.
5. **매 프레임 React 리렌더.** `Car`의 `useFrame`이 `setPlayerPosition`/`setSpeed`/`setPlayerProgress`를 호출해 810줄 컴포넌트와 HUD·Minimap이 초당 60회 리렌더된다. `carPositions`도 매 프레임 Map을 복제한다.
6. **명명 정합성 붕괴 및 문서 낡음.** Tokyo 트랙 설정이 `silverstone-countryside-circuit.ts`에 들어 있다. 문서는 트랙 1개 + AI 4대라 기술하지만 실제로는 트랙 3개 + AI 전면 제거(`AI_COLORS = []`) 상태다.
7. **테스트·포맷 체계 부재.** 테스트는 `expect(true).toBe(true)` 한 개뿐이고 Makefile과 prettier 설정이 없다.

## 2. 예상 임팩트

**영향 모듈**

| 대상 | 변경 성격 |
|---|---|
| `tsconfig.json`, `package.json`, `.github/workflows/deploy.yml` | 빌드/CI 설정 |
| `src/components/game/Spectators.tsx` | 버그 수정 (렌더 결과 변화) |
| `src/components/game/RacingGame.tsx`, `Car.tsx`, `Minimap.tsx`, `GameHUD.tsx` | 상태 전달 방식 리팩토링 |
| `src/components/game/tracks/*` | 파일명 변경 (identifier 불변) |
| `src/integrations/supabase/types.ts` | 재생성 |
| `supabase/migrations/*` | 신규 마이그레이션 2건 |
| `README.md`, `docs/ARCHITECTURE.md`, `index.html` | 문서/메타 갱신 |

**성능**: 매 프레임 리렌더 제거로 CPU 사용량 감소 예상. 렌더 결과는 동일해야 한다.

**가용성**: DB 제약 추가는 기존 4개 행을 위반하지 않는지 먼저 검증한다. 위반 시 마이그레이션이 실패하므로 사전 확인이 필수다.

**사용자 경험**: 관중석이 다시 보인다(현재 안 보임). 그 외 게임 플레이는 동일해야 한다.

## 3. 구현 방법 비교

### 3-1. 타입체크 도입 방식

| 방법 | 장점 | 단점 |
|---|---|---|
| A. `tsc -b`로 project references 유지 | 기존 구조 보존, node/app 분리 유지 | 증분 빌드 산출물(`.tsbuildinfo`) 관리 필요 |
| B. `tsconfig.json`을 단일 설정으로 병합 | 단순, `tsc --noEmit`이 직관적으로 동작 | vite 템플릿 관례에서 벗어남, node 설정과 lib 충돌 |

**선택: A.** 기존 app/node 분리는 vite 표준이고 `lib`/`types`가 서로 다르다. 병합하면 `vite.config.ts`(node)와 `src`(DOM)의 타입 환경이 섞인다. `tsc -b`가 references를 정확히 따라가므로 구조를 그대로 두고 검사만 살린다.

### 3-2. 매 프레임 리렌더 제거 방식

| 방법 | 장점 | 단점 |
|---|---|---|
| A. 전역 상태 라이브러리(zustand) 도입 | R3F 생태계 표준, 선택적 구독 | 의존성 추가, 게임 상태 전면 재작성 |
| B. ref + 소비자 내부 `useFrame` 구독 | 의존성 0, 변경 범위 최소 | HUD가 HTML 오버레이라 Canvas 밖에서 `useFrame` 불가 |
| C. ref + Canvas 내부 브리지 컴포넌트가 throttle된 setState 수행 | 의존성 0, HTML HUD 유지, 갱신 빈도 제어 가능 | throttle 주기 선택 필요 |

**선택: C.** HUD·Minimap은 Canvas 밖 HTML이라 `useFrame`을 직접 쓸 수 없다(B 불가). zustand 도입은 이번 감사 범위를 넘는다(A 과함). 물리 값은 ref로 옮기고, Canvas 안의 브리지 컴포넌트가 ~10Hz로만 setState 한다. 속도계·미니맵은 60Hz 갱신이 필요 없다. 카메라는 이미 Canvas 안이므로 ref를 직접 읽는다.

### 3-3. 트랙 identifier 처리

| 방법 | 장점 | 단점 |
|---|---|---|
| A. identifier까지 표시명에 맞춰 변경 | 완전한 명명 일관성 | **기존 DB `track_id` 행과 localStorage 고스트 키가 고아가 된다** |
| B. 파일명만 identifier에 맞춰 변경 | 데이터 호환 유지 | displayName과 identifier 불일치는 남음 |

**선택: B.** identifier는 단순 명명 대상이 아니라 **데이터 키**다. `leaderboard.track_id`(기본값 `'istanbul-park'`, 기존 행 존재)와 `drift-buddy-ghost-${identifier}` localStorage 키가 이 값에 묶여 있다. 변경하면 기존 기록이 유실된다. 파일명을 identifier에 맞추고, displayName이 다른 이유를 코드 주석으로 남긴다.

## 4. 구현 단계

- [ ] Step 1: `tsconfig.json` 정비 + `typecheck` 스크립트 추가 + `deploy.yml`에 게이트 추가. `npm run typecheck`가 에러 5건을 보고하는 것으로 검증.
- [ ] Step 2: `Spectators.tsx` 섀도잉 제거, 로컬 타입을 `GrandstandConfiguration`으로 교체. 관중석 렌더 확인.
- [ ] Step 3: `TrackObjects.tsx:2332` readonly 튜플 에러 수정.
- [ ] Step 4: `track_id` 마이그레이션 파일 추가(라이브 상태 반영) + `types.ts` 재생성. `Leaderboard.tsx` 타입 에러 2건 해소 확인.
- [ ] Step 5: 리더보드 CHECK 제약 마이그레이션 작성. 기존 4개 행 위반 여부 사전 검증. **prod 적용 전 사용자 확인.**
- [ ] Step 6: 물리 값을 ref로 이동 + Canvas 내 브리지 컴포넌트로 throttle된 상태 갱신. 랩 카운트/고스트 기록 로직 보존 검증.
- [ ] Step 7: `silverstone-countryside-circuit.ts` → `tokyo-city-circuit.ts` 파일명 변경, import 갱신.
- [ ] Step 8: 하드코딩된 `identifier === "tokyo-city-circuit"` 3곳을 config 플래그로 대체.
- [ ] Step 9: 죽은 AI 코드 제거(`Car.tsx` AI 분기, `AI_COLORS`, `Minimap` ai 색상 맵, 미사용 props).
- [ ] Step 10: `README.md`, `docs/ARCHITECTURE.md`, `index.html`(title/og:image) 갱신 + `public/logo.jpg` 배치.
- [ ] Step 11: prettier 의존성/설정 추가, `.env`를 `.gitignore`에 추가, Makefile 작성.
- [ ] Step 12: 순수 함수 단위 테스트 작성.
- [ ] Step 13: `make lint && make typecheck && make test` 전체 통과 확인.

## 5. 테스트 계획

**단위 테스트**

- [ ] `formatTime`: 0초, 59.999초, 1분 경계, 10분 이상
- [ ] `buildTrackPath`: 제어점 개수 보존, closed 루프 여부
- [ ] `buildTrackBounds`: inner/outer/center 길이 일치, inner-outer 간격이 trackWidth와 일치
- [ ] `findFrameIndex`(GhostCar): 경계값, 첫 프레임 이전, 마지막 프레임 이후, 정확 일치
- [ ] `seededRandom`: 동일 시드 → 동일 출력(결정성), 출력 범위 [0,1)
- [ ] `isPositionSafe`: 트랙 위 좌표 거부, 충분히 먼 좌표 허용
- [ ] `getTrackConfiguration`: 유효 identifier 반환, 미등록 identifier에서 throw
- [ ] 각 트랙 config: identifier 중복 없음, 파일명과 identifier 일치

**통합 테스트**

- [ ] 시나리오 1: `npm run typecheck` 에러 0건
- [ ] 시나리오 2: `npm run build` 성공, 번들 생성 확인
- [ ] 시나리오 3: 개발 서버 기동 → 3개 트랙 각각 선택 후 렌더 확인(관중석 표시 포함), 콘솔 에러 0건
- [ ] 시나리오 4: 레이스 1랩 완주 → 랩 타임 기록, 고스트 저장, 리더보드 제출 동작
- [ ] 시나리오 5: 제약 위반 INSERT(`best_lap_time = -1`)가 거부되는지 확인

## 6. 사이드 이펙트

| 항목 | 판단 |
|---|---|
| 관중석이 새로 보이게 됨 | **의도된 변화.** 원래 렌더되어야 했던 것. 다만 draw call이 늘어 초기 로드가 느려질 수 있어 계측 필요. |
| ref 리팩토링이 랩 카운트/고스트 기록을 깨뜨릴 위험 | `prevProgressRef` 기반 랩 감지와 고스트 샘플링(100ms)은 이미 ref/시간 기반이라 throttle 영향을 받지 않아야 한다. 통합 테스트 시나리오 4로 검증. |
| DB CHECK 제약이 기존 행을 위반 | 적용 전 SELECT로 검증. 위반 시 마이그레이션 중단하고 사용자에 보고. |
| identifier 변경으로 인한 기록 유실 | **회피함.** identifier 불변 결정(3-3). |
| 하위 호환성 | localStorage 고스트 키와 `leaderboard.track_id` 값 모두 유지되므로 깨지지 않음. |
| 마이그레이션 필요 | 신규 2건(track_id 반영, CHECK 제약). track_id 마이그레이션은 라이브에 이미 적용된 상태를 기록하는 것이므로 멱등하게 작성한다. |
| CI에 typecheck 게이트 추가 | 기존 타입 에러를 모두 고친 뒤 추가해야 배포가 막히지 않는다. Step 1에서 스크립트만 넣고, 게이트는 에러 해소 후 활성화. |

## 7. 보안 검토

| 항목 | 판단 |
|---|---|
| OWASP A01 접근 통제 실패 | **해당.** 리더보드 INSERT가 `WITH CHECK (true)`로 무제한 허용. 값 범위 제약을 추가한다. 익명 제출 자체는 게임 특성상 유지하되, 물리적으로 불가능한 값을 차단한다. |
| OWASP A03 인젝션 | 해당 없음. Supabase 클라이언트가 파라미터 바인딩을 수행하고 원시 SQL 조립이 없다. 사용자 입력은 `name`(≤10자) 뿐이며 React가 렌더 시 이스케이프한다. |
| OWASP A04 안전하지 않은 설계 | **해당.** 랩 타임을 클라이언트가 계산해 그대로 신뢰한다. 서버 측 재현이 불가능한 구조이므로 완전 해결은 불가. 범위 제약으로 완화하고, 한계를 문서에 명시한다. |
| OWASP A05 보안 설정 오류 | **해당.** `.env`가 `.gitignore`에 없다(현재까지 커밋된 이력은 없음). 추가한다. |
| 인증/인가 변경 | 없음. 익명 접근 모델 유지. |
| 민감 데이터 | 없음. `VITE_*` 값은 설계상 공개되는 publishable key이며 번들에 포함되는 것이 정상이다. RLS가 실제 접근 통제를 담당한다. |
| PCI-DSS | 해당 없음. 결제 데이터 없음. |

## 진행 기록

(구현 중 갱신)
