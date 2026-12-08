# 지진 관측 보드

**지난 24시간 전 세계 지진 수**(USGS, 규모 2.5 이상)를 매일 조회해 하루 1건씩 **저장**하고, 지역별·규모별로 **정리**하며, fresh / stale / error 상태와 로그로 **관측**하는 대시보드입니다.
비밀키가 필요 없는 공개 JSON API만 다룹니다. 서버 없이 정적 파일만으로 동작합니다.

## 바로 보기

- 배포 주소: https://flameehyun.github.io/QUAKE_Board/ (로그인 없이 열림)
- 대시보드: `index.html`
- 자동 테스트: `tests/index.html` (합성 데이터와 모의 시계만 사용)

> `index.html`을 파일로 직접 열면 브라우저가 JSON 파일 읽기를 막을 수 있어요. GitHub Pages에 올리거나 로컬 웹 서버로 여세요.

## 폴더 구조

```
index.html                화면 (현재 값 · 지역별·규모별 정리 · 일별 기록 · 대조 · 실패 재현 · 로그 · 정의)
css/style.css             연하늘 공공 스타일
js/core.js                호출 · 응답 검증 · 실패 유형 분류 · KST 날짜 키 · 전일 대비 · 지역별/규모별 정리 (브라우저/Node 공용)
js/store.js               이 브라우저 저장소 (마지막 정상값, 브라우저 기록, 로그)
js/app.js                 화면 동작
js/globe.js               지진 위치 지구본 (d3·세계 지도는 CDN에서 브라우저가 직접 받음, 키 없음)
datasets.json             데이터셋 정의 (어디서 어떤 필드를 읽는지)
data/records.json         실제 일별 기록 (수집 스크립트만 수정)
fixtures/failures.json    합성 실패 fixture 5종 (실제 화면 흉내)
fixtures/t04/             과제 공개 합성 fixture 9개 (원본 그대로)
tests/                    자동 테스트 (브라우저: index.html, Node: run.js)
scripts/collect.js        실제 조회 → data/records.json 저장
.github/workflows/collect.yml   수동 실행 수집 워크플로
```

## 핵심 규칙

| 항목 | 규칙 |
|---|---|
| 기준 시간대 | Asia/Seoul (UTC+9). 출처 시각·조회 시각 모두 KST로 표기하고 원본 시각 값도 함께 보여줌 |
| 일별 기록 고유키 | 조회 시각을 Asia/Seoul로 바꾼 날짜 `YYYY-MM-DD` (UTC 날짜 아님) |
| 같은 날짜 재실행 | 그날 기록 1건을 최신 성공값으로 덮어쓰고 `runs` +1 |
| 다음 날짜 | 새 기록 1건 추가 |
| 전일 대비 | 조회 날짜 오름차순, `뒤 값 − 앞 값`, 데이터셋의 소수 자릿수로 반올림 |
| 실패 시 | 마지막 정상값을 지우지 않고 `status: stale` + `error_code` 표시, 재시도 버튼 |
| 성공 시 | `status: fresh`, `error_code: none` |

## 실패 다섯 유형 (합성 fixture)

| fixture | error_code (화면) | 세부 코드 | 화면 설명 | 다음 조치 |
|---|---|---|---|---|
| 응답 지연 | `timeout` | `TIMEOUT` | 5초 안에 응답 없음 | 잠시 뒤 재시도 |
| 401/403 거부 | `auth` | `AUTH_REJECTED` | HTTP 403 거부 | 이용 정책·인증 요구 변경 확인 |
| 호출 제한 | `rate_limit` | `RATE_LIMITED` | HTTP 429, Retry-After 60초 | 안내 시간 뒤 재시도 |
| 오프라인 | `offline` | `OFFLINE` | 기기 오프라인 | 네트워크 연결 확인 |
| 응답 형식 변경 | `schema_error` | `SCHEMA_CHANGED` | 예상 필드 없음 | 데이터셋 필드 경로 수정 |

화면의 `error_code`는 과제 계약 어휘(`none`·`timeout`·`auth`·`rate_limit`·`offline`·`schema_error`)를 씁니다. 세부 코드는 설명용으로만 같이 보여요. 화면의 **실패 재현** 탭에서 버튼으로 재생하며, 합성 결과는 일별 기록과 마지막 정상값에 저장되지 않습니다.

## T04 공개 fixture 재생 (과제 공개 자산)

`fixtures/t04/`에는 과제가 공개한 합성 fixture 9개를 **원본 그대로** 넣었습니다. 받은 꾸러미의 `asset-manifest.json` SHA-256과 17개 파일 모두 일치하는 것을 확인했습니다.

- **실패 재현** 탭 맨 위 "T04 공개 fixture 재생" 카드에서 버튼을 누르면, 매번 reset 뒤 정해진 순서로 재생합니다.
  - 정상·일별 저장: `D1-A → D1-B → D2` (같은 날짜는 같은 record_id 1건, 다음 날짜는 새 행, 변화 15)
  - 실패 5종: `D1-A → D1-B → 실패 1개` (stale / 해당 error_code, 저장값 105와 행 1건 유지)
  - 오류 뒤 회복: `D1-A → D1-B → TIMEOUT` 뒤 **다시 시도** 버튼 → `T04-RECOVER-D2` (fresh / none, 행 2건, 2026-08-25 새 행 1건, 저장값 120)
- 단계마다 fixture의 `expected`(freshness·error_code·row_count·stored_value·delta·record_date·같은 record_id)와 실제 결과를 표로 대조합니다.
- 재생은 **합성 평가 상태**만 바꿉니다. 실제 지진 값·일별 기록·브라우저 저장소에는 손대지 않습니다.
- 성공 저장은 실제 조회와 같은 `upsertDaily`·`withChanges` 함수를 씁니다 (`js/core.js`의 `evalApply`).
- 자동 테스트 `t04-success`·`t04-failures`·`t04-recover`가 같은 순서를 검사합니다.

## 배포 (GitHub Pages)

1. 이 폴더 전체를 새 공개 저장소에 올립니다.
2. 저장소 Settings → Pages → Branch `main` / `/ (root)` → Save
3. 잠시 뒤 `https://<계정>.github.io/<저장소>/` 로 로그인 없이 열립니다.

## 실제 일별 기록 남기기 (서로 다른 KST 날짜 2건)

1. 저장소 → Actions → **일별 기록 수집** → Run workflow → 데이터셋 ID 확인 (기본값 `quakes-24h`)
2. 첫째 날 1번, **KST 날짜가 바뀐 뒤** 다른 날 1번 실행합니다. 지진 수는 "조회 시점 기준 지난 24시간" 값이라 두 날 모두 비슷한 시각에 실행하는 게 비교하기 좋아요.
3. 워크플로가 테스트 → 실제 조회 → `data/records.json` 커밋까지 합니다. 같은 날 다시 실행해도 기록은 1건으로 유지됩니다.

> 자동 예약은 넣지 않았습니다. 기록이 원하는 날짜에만 정확히 남게 하려는 것입니다.
> 기록 파일을 손으로 만들거나 고치지 마세요.

## 지역별 · 규모별 정리

- **지구본**: 같은 응답의 좌표(`features[].geometry.coordinates`)로 점을 찍어요. 규모 = 점 크기, 최근 3시간 = 물결. 점에 마우스를 올리면 회전이 멈추고 규모·한글 지역·원문 위치·KST 시각이 보여요. 지도를 못 받으면 격자만, d3를 못 받으면 안내 문구만 보여요.
- **지역 묶음**: 동아시아 · 남·중앙아시아 · 동남아·오세아니아 · 아메리카 · 유럽·중동·아프리카 · 남극·대양. 이름이 아니라 좌표로 나눠요. 누르면 막대와 지구본이 함께 바뀌고, 대표값·일별 기록은 늘 전체 값이에요.
- **한글 지역명**: 알래스카, 피지 제도 남쪽, 통가 부근처럼 옮기고, 사전에 없는 지역은 원문 그대로 둬요.
- 대표값(일별 기록 · 전일 대비 대상)은 `metadata.count` 하나입니다.
- 같은 응답의 `features[].properties.place` 마지막 쉼표 뒤를 지역으로, `mag`를 규모 구간(2.5~3.9 / 4.0~4.9 / 5.0~5.9 / 6.0 이상)으로 셉니다. 지역명은 USGS 표기 그대로이고 `CA`, `MX`만 풀어 씁니다.
- 지역별 합계가 `metadata.count`와 같은지 화면에서 바로 대조합니다.
- 다른 데이터셋으로 바꾸려면 `datasets.json`의 정의만 바꾸면 됩니다 (주소에 `key`, `token`, `serviceKey` 같은 비밀값이 있으면 거부).

## 비밀값 검색 (제출 전)

```bash
git grep -n -i -E "api[_-]?key|servicekey|secret|token=|password" $(git rev-list --all)
```

결과가 0건이어야 합니다. 브라우저 개발자 도구 Network 탭에서도 요청 주소에 키가 없는지 확인하세요.

## 짧은 확인 방법 (제출용 초안: 주소를 채워서 사용)

1. 어디로: https://flameehyun.github.io/QUAKE_Board/
2. 무엇을: "실패 재현" 탭에서 실패 버튼 하나 클릭 → "실제 소스로 다시 시도" 클릭
3. 통과 시: 값·단위·출처·출처 시각·조회 시각·기준 시간대와 `status: fresh`, 일별 기록 2건과 전일 대비 재계산 "일치"가 보임
4. 실패 시: 빨간 배너에 실패 유형·`error_code`·다음 조치, 마지막 정상값에 "오래된 값 (stale)" 표시

## 출처 표기

- Earthquake data: [U.S. Geological Survey](https://earthquake.usgs.gov/earthquakes/feed/) (public domain)
- 지도: [world-atlas](https://github.com/topojson/world-atlas) (Natural Earth, public domain), [d3](https://d3js.org/) (ISC)
