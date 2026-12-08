# 지진 관측 보드 (QUAKE_Board)

**지난 24시간 전 세계 지진 수**(USGS, 규모 2.5 이상)를 조회해 하루 1건씩 **저장**하고, 지역별·규모별로 **정리**하며, `fresh / stale` 상태와 `error_code`로 **관측**하는 대시보드입니다.

- 비밀키가 필요 없는 공개 JSON API만 씁니다.
- 서버 없이 정적 파일만으로 동작합니다.
- 계정, 로그인, 인증, 초대, 비밀번호, OAuth, CAPTCHA 없이 열립니다.

## 바로 보기

| 무엇 | 주소 |
|---|---|
| 대시보드 | https://flameehyun.github.io/QUAKE_Board/ |
| 자동 테스트 | https://flameehyun.github.io/QUAKE_Board/tests/ |
| 소스 | https://github.com/flameehyun/QUAKE_Board |
| 데이터 원천 | https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/2.5_day.geojson |

## 짧은 확인 방법

1. **어디로 가나요**: https://flameehyun.github.io/QUAKE_Board/ 를 새 시크릿 창에서 엽니다.
2. **무엇을 하나요**
   1. 위쪽에서 값, 단위(건), 출처(USGS), 출처 시각, 조회 시각, Asia/Seoul을 확인합니다.
   2. **실패 재현** 탭 → "T04 공개 fixture 재생"에서 **오류 뒤 회복**을 누른 뒤 **다시 시도**를 누릅니다.
   3. **일별 기록** 탭에서 날짜 2건과 전일 대비를 봅니다.
3. **무엇이 보이면 통과인가요**
   - 실제 값은 `status: fresh`, `error_code: none`으로 보입니다.
   - 재생 결과가 `stale / timeout`에서 `fresh / none`으로 바뀌고, 행이 2건이 되며, 대조표가 "모두 일치"로 나옵니다.
   - 일별 기록에 서로 다른 KST 날짜 2건이 있고, 전일 대비 재계산이 "화면값과 일치"로 나옵니다.
4. **안 될 때 무엇이 보이나요**
   - 빨간 배너에 실패 유형, `error_code`, 다음 조치가 나옵니다.
   - 마지막 정상값은 지워지지 않고 "오래된 값 (stale)"으로 남습니다.

## 과제 조건 확인 위치

| 조건 | 어디서 확인하나요 |
|---|---|
| C01·C02·C29~C33 공개 접근 | 위 주소들은 모두 계정·로그인·인증 없이 열림 |
| C03 실제 동적 값 | USGS 2.5_day 피드의 `metadata.count` (15분마다 다시 조회) |
| C04~C09 값·단위·출처·두 시각·시간대 | 맨 위 요약 타일과 "값의 근거" (한 줄 요약, 누르면 펼침) |
| C10 원자료·저장값·화면값 일치 | **원본·저장·화면 대조** 탭 |
| C11 비밀키 0건 | 아래 "비밀값 검색" 명령, 키 없는 공개 API만 사용 |
| C12~C16 실패 5종 | **실패 재현** 탭 (공개 fixture 재생 + 실제 화면 흉내) |
| C17·C18 마지막 정상값 유지 + stale | 실패 뒤 배너와 값 옆 "오래된 값 (stale)" 표시 |
| C19 다시 시도 → RECOVER-D2 | 실패 재현 탭 → 오류 뒤 회복 → **다시 시도 (T04-RECOVER-D2 재생)** |
| C20·C21 같은 날 1건 / 다음 날 새 행 | 공개 fixture "정상·일별 저장", 자동 테스트 |
| C22~C24 실제 날짜 2건·일치·변화 재계산 | **일별 기록** 탭 (`data/records.json`) |
| C25·C26 개인정보 0건, 합성 시험값만 | 지진 공개 통계만 다룸. 실패 재생은 합성 fixture만 사용 |

## 핵심 규칙

| 항목 | 규칙 |
|---|---|
| 기준 시간대 | Asia/Seoul (UTC+9). 출처 시각·조회 시각을 KST로 표기하고 원본 시각 값도 함께 보여줌 |
| 일별 기록 고유키 | 조회 시각을 Asia/Seoul로 바꾼 날짜 `YYYY-MM-DD` (UTC 날짜 아님) |
| 같은 날짜 재실행 | 그날 기록 1건을 최신 성공값으로 덮어쓰고 `runs` +1 |
| 다음 날짜 | 새 기록 1건 추가 |
| 전일 대비 | 조회 날짜 오름차순으로 `뒤 값 − 앞 값`. 단위가 다르면 계산하지 않음 |
| 성공 시 | `status: fresh`, `error_code: none` |
| 실패 시 | 마지막 정상값을 지우지 않고 `status: stale`과 `error_code`, 다시 시도 버튼을 보여줌 |

## 실패 다섯 유형

화면의 `error_code`는 과제 계약의 어휘를 씁니다. 세부 코드는 설명용으로만 함께 보여 줍니다.

| 유형 | error_code | 세부 코드 | 화면 설명 | 다음 조치 |
|---|---|---|---|---|
| 응답 지연 | `timeout` | `TIMEOUT` | 제한 시간 안에 응답 없음 | 잠시 뒤 재시도 |
| 401/403 거부 | `auth` | `AUTH_REJECTED` | 외부 원천이 요청 거부 | 이용 정책 변경 확인 |
| 호출 제한 | `rate_limit` | `RATE_LIMITED` | HTTP 429, Retry-After 안내 | 안내 시간 뒤 재시도 |
| 오프라인 | `offline` | `OFFLINE` | 네트워크 연결 없음 | 연결 확인 |
| 응답 형식 변경 | `schema_error` | `SCHEMA_CHANGED` | 필수 필드·타입이 바뀜 | 필드 경로 수정 |

> `auth`는 외부 데이터 원천이 거절했다는 뜻입니다. 이 사이트에는 로그인이 없습니다.

**실패 재현** 탭에는 두 가지가 있습니다.

### 1. T04 공개 fixture 재생 (과제 공개 자산)

`fixtures/t04/`에는 과제가 공개한 합성 fixture 9개를 원본 그대로 넣었습니다. 꾸러미의 `asset-manifest.json`에 적힌 SHA-256 값과 17개 파일이 모두 일치하는 것을 확인했습니다.

버튼마다 reset한 뒤 정해진 순서로 재생합니다.

| 버튼 | 순서 | 결과 |
|---|---|---|
| 정상·일별 저장 | D1-A → D1-B → D2 | 같은 날짜는 같은 record_id로 1건, 다음 날짜는 새 행, 변화 15 |
| 실패: … (5개) | D1-A → D1-B → 실패 1개 | `stale / 해당 error_code`, 저장값 105와 행 1건 유지 |
| 오류 뒤 회복 | D1-A → D1-B → TIMEOUT | `stale / timeout`, 행 1건, 저장값 105 |
| 다시 시도 | → RECOVER-D2 | `fresh / none`, 행 2건, 2026-08-25 새 행 1건, 저장값 120 |

- 단계마다 fixture의 `expected` 값과 실제 결과를 표로 대조합니다. 대조 항목은 freshness, error_code, row_count, stored_value, delta, record_date, 같은 record_id입니다.
- 재생은 합성 평가 상태만 바꿉니다. 실제 지진 값, 일별 기록, 브라우저 저장소는 건드리지 않습니다.
- 성공 저장은 실제 조회와 같은 `upsertDaily`·`withChanges` 함수를 씁니다 (`js/core.js`의 `evalApply`).

### 2. 실제 화면에서 실패 흉내 내기

`fixtures/failures.json`의 합성 응답을 실제 조회 경로에 넣습니다. 이렇게 하면 진짜 화면에서 배너가 어떻게 바뀌고, stale 표시가 어떻게 붙고, 다시 시도가 어떻게 동작하는지 볼 수 있습니다. 결과는 일별 기록이나 마지막 정상값에 저장되지 않습니다.

## 실제 일별 기록 (서로 다른 KST 날짜 2건)

1. 저장소 → Actions → **일별 기록 수집** → Run workflow를 누릅니다. 데이터셋 ID는 기본값 `quakes-24h` 그대로 둡니다.
2. 워크플로는 자동 테스트, 실제 조회, `data/records.json` 커밋 순서로 진행합니다. 커밋은 `github-actions[bot]`이 합니다.
3. 첫째 날 한 번, KST 날짜가 바뀐 다른 날 한 번 실행합니다. 지진 수는 조회 시점 기준 "지난 24시간" 값이라 비슷한 시각(오후 4시쯤)에 실행합니다.

> 자동 예약은 넣지 않았습니다. 기록이 원하는 날짜에만 정확히 남게 하려는 것입니다.
> 기록 파일은 손으로 만들거나 고치지 않습니다.

## 지역별 · 규모별 정리

| 항목 | 내용 |
|---|---|
| 대표값 | `metadata.count` 하나만 씁니다. 일별 기록과 전일 대비의 대상입니다 |
| 지구본 | 같은 응답의 좌표로 점을 찍습니다. 규모는 점 크기, 최근 3시간은 물결로 나타냅니다. 점에 마우스를 올리면 규모·한글 지역·원문 위치·KST 시각이 보입니다 |
| 지역 묶음 | 동아시아 · 남·중앙아시아 · 동남아·오세아니아 · 아메리카 · 유럽·중동·아프리카 · 남극·대양. 이름이 아니라 좌표로 나눕니다 |
| 한글 지역명 | 알래스카, 피지 제도 남쪽, 통가 부근처럼 옮깁니다. 사전에 없는 지역은 원문 그대로 둡니다 |
| 규모 구간 | 2.5~3.9 / 4.0~4.9 / 5.0~5.9 / 6.0 이상 |
| 합계 대조 | 지역별 합계가 `metadata.count`와 같은지 화면에서 바로 보여 줍니다 |

## 폴더 구조

```
index.html                화면 (요약 · 지구본 · 지역별/규모별 · 일별 기록 · 대조 · 실패 재현 · 로그 · 정의)
css/style.css             흑갈색 포인트 스타일, 반응형 (960px · 560px)
js/core.js                호출 · 검증 · 실패 분류 · KST 날짜 키 · 일별 저장 · 전일 대비 · fixture 재생 · 지역 정리 (브라우저/Node 공용)
js/store.js               이 브라우저 저장소 (마지막 정상값, 브라우저 기록, 로그)
js/app.js                 화면 동작
js/globe.js               지진 위치 지구본 (d3·세계 지도는 CDN에서 받음, 키 없음)
datasets.json             데이터셋 정의 (어디서 어떤 필드를 읽는지)
data/records.json         실제 일별 기록 (수집 워크플로만 수정)
fixtures/t04/             과제 공개 합성 fixture 9개 (원본 그대로)
fixtures/failures.json    실제 화면용 합성 실패 응답 5종
tests/                    자동 테스트 17개 (브라우저: index.html, Node: run.js)
scripts/collect.js        실제 조회 → data/records.json 저장
.github/workflows/collect.yml   수동 실행 수집 워크플로
docs/                     기획서 · 화면 목업
```

## 로컬에서 실행

정적 파일이라 아무 웹 서버로나 열면 됩니다. `index.html`을 파일로 바로 열면 브라우저가 JSON 읽기를 막을 수 있습니다.

```bash
npx serve .          # 또는 python -m http.server 8000
node tests/run.js    # 자동 테스트 (Node 18 이상)
```

## 배포

- GitHub Pages가 `main` 브랜치 루트(`/`)를 그대로 배포합니다.
- 푸시하면 1분 안팎으로 https://flameehyun.github.io/QUAKE_Board/ 에 반영됩니다.
- 빌드 단계는 없습니다.

## 비밀값 검색 (제출 전)

```bash
git grep -n -i -E "api[_-]?key|servicekey|secret|token=|password" $(git rev-list --all)
```

아래 두 가지만 나오면 정상입니다.

- 이 README에 적힌 검색 명령 자체
- 테스트 속 가짜 주소 `serviceKey=abc`. 키가 든 주소를 거부하는지 시험하는 합성값입니다.

브라우저 개발자 도구의 Network 탭에서도 요청 주소에 키가 없는지 확인할 수 있습니다.

## 출처 표기

- 지진 데이터: [U.S. Geological Survey](https://earthquake.usgs.gov/earthquakes/feed/) (public domain)
- 지도: [world-atlas](https://github.com/topojson/world-atlas) (Natural Earth, public domain)
- 렌더링: [d3](https://d3js.org/) (ISC)
- 실패·복구 재생: 과제 T04 공개 합성 fixture 꾸러미 (합성 데이터)
