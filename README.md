# 데이터 관측 보드

공개 데이터셋을 **정리**(등록부) · **저장**(하루 1건 일별 기록) · **관측**(fresh / stale / error 상태와 로그) · **관리**(추가·수정·삭제)하는 대시보드입니다.
비밀키가 필요 없는 공개 JSON API만 다룹니다. 서버 없이 정적 파일만으로 동작합니다.

## 바로 보기

- 대시보드: `index.html`
- 자동 테스트: `tests/index.html` (합성 데이터와 모의 시계만 사용)

> `index.html`을 파일로 직접 열면 브라우저가 JSON 파일 읽기를 막을 수 있어요. GitHub Pages에 올리거나 로컬 웹 서버로 여세요.

## 폴더 구조

```
index.html                화면 (목록 · 현재 값 · 일별 기록 · 대조 · 실패 재현 · 로그 · 정의)
css/style.css             연하늘 공공 스타일
js/core.js                호출 · 응답 검증 · 실패 유형 분류 · KST 날짜 키 · 전일 대비 (브라우저/Node 공용)
js/store.js               이 브라우저 저장소 (추가한 데이터셋, 마지막 정상값, 브라우저 기록, 로그)
js/app.js                 화면 동작
datasets.json             공개 데이터셋 등록부
data/records.json         실제 일별 기록 (수집 스크립트만 수정)
fixtures/failures.json    합성 실패 fixture 5종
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

| fixture | error_code | 화면 설명 | 다음 조치 |
|---|---|---|---|
| 응답 지연 | `TIMEOUT` | 5초 안에 응답 없음 | 잠시 뒤 재시도 |
| 401/403 거부 | `AUTH_REJECTED` | HTTP 403 거부 | 이용 정책·인증 요구 변경 확인 |
| 호출 제한 | `RATE_LIMITED` | HTTP 429, Retry-After 60초 | 안내 시간 뒤 재시도 |
| 오프라인 | `OFFLINE` | 기기 오프라인 | 네트워크 연결 확인 |
| 응답 형식 변경 | `SCHEMA_CHANGED` | 예상 필드 없음 | 데이터셋 필드 경로 수정 |

화면의 **실패 재현** 탭에서 버튼으로 재생합니다. 합성 결과는 일별 기록과 마지막 정상값에 저장되지 않습니다.

## 배포 (GitHub Pages)

1. 이 폴더 전체를 새 공개 저장소에 올립니다.
2. 저장소 Settings → Pages → Branch `main` / `/ (root)` → Save
3. 잠시 뒤 `https://<계정>.github.io/<저장소>/` 로 로그인 없이 열립니다.

## 실제 일별 기록 남기기 (서로 다른 KST 날짜 2건)

1. 저장소 → Actions → **일별 기록 수집** → Run workflow → 데이터셋 ID 입력 (예: `usd-krw`)
2. 첫째 날 1번, **KST 날짜가 바뀐 뒤** 다른 날 1번 실행합니다.
3. 워크플로가 테스트 → 실제 조회 → `data/records.json` 커밋까지 합니다. 같은 날 다시 실행해도 기록은 1건으로 유지됩니다.

> 자동 예약은 넣지 않았습니다. 기록이 원하는 날짜에만 정확히 남게 하려는 것입니다.
> 기록 파일을 손으로 만들거나 고치지 마세요.

## 데이터셋 추가

- 화면의 **+ 추가**: 이 브라우저에만 저장됩니다. "테스트 조회"로 값·단위·출처 시각을 먼저 확인하세요.
- 공개 등록: "등록부용 JSON 복사" 결과를 `datasets.json`의 `datasets` 배열에 붙여 넣고 커밋합니다.
- 주소에 `key`, `token`, `serviceKey` 같은 비밀값이 있으면 등록을 거부합니다.

## 비밀값 검색 (제출 전)

```bash
git grep -n -i -E "api[_-]?key|servicekey|secret|token=|password" $(git rev-list --all)
```

결과가 0건이어야 합니다. 브라우저 개발자 도구 Network 탭에서도 요청 주소에 키가 없는지 확인하세요.

## 짧은 확인 방법 (제출용 초안: 주소를 채워서 사용)

1. 어디로: `https://<계정>.github.io/<저장소>/`
2. 무엇을: 왼쪽에서 데이터셋 선택 → "실패 재현" 탭에서 실패 버튼 하나 클릭 → "실제 소스로 다시 시도" 클릭
3. 통과 시: 값·단위·출처·출처 시각·조회 시각·기준 시간대와 `status: fresh`, 일별 기록 2건과 전일 대비 재계산 "일치"가 보임
4. 실패 시: 빨간 배너에 실패 유형·`error_code`·다음 조치, 마지막 정상값에 "오래된 값 (stale)" 표시

## 출처 표기

- Air quality / Weather data by [Open-Meteo.com](https://open-meteo.com/) (CC BY 4.0), Copernicus Atmosphere Monitoring Service
- Rates By [Exchange Rate API](https://www.exchangerate-api.com)
