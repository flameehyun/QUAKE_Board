// ===== 공통 로직 (브라우저 화면과 Node 수집 스크립트가 함께 씀) =====
// 데이터셋 정의(어디서, 어떤 필드를 읽을지)만 바꾸면 어떤 공개 JSON API든 같은 방식으로
//   호출 → 검증·정규화 → 실패 유형 분류 → Asia/Seoul 날짜 기준 하루 1건 저장 → 전일 대비 계산
// 을 합니다. 비밀키가 필요 없는 공개 API만 등록하세요. 이 파일에 키나 개인정보를 넣지 마세요.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Core = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  const TIMEZONE = 'Asia/Seoul';
  const TIMEZONE_LABEL = 'Asia/Seoul (UTC+9, KST)';
  const TIMEOUT_MS = 5000;

  // ---------- 실패 유형: 상태 설명 + 다음 조치 ----------
  const ERRORS = {
    TIMEOUT: {
      title: '응답 지연',
      explain: (e) => `데이터 소스가 ${+(e.timeoutMs / 1000).toFixed(1)}초 안에 응답하지 않았어요.`,
      action: '잠시 뒤 다시 시도하세요. 계속 늦으면 데이터 소스의 상태 안내를 확인하세요.',
    },
    AUTH_REJECTED: {
      title: '접근 거부',
      explain: (e) => `데이터 소스가 요청을 거부했어요 (HTTP ${e.status}).`,
      action: '다시 시도해도 풀리지 않을 수 있어요. 데이터 소스의 이용 정책이나 인증 요구가 바뀌었는지 확인하세요.',
    },
    RATE_LIMITED: {
      title: '호출 제한',
      explain: (e) => `호출 한도를 넘었어요 (HTTP 429${e.retryAfter ? `, ${e.retryAfter}초 뒤 재시도 가능` : ''}).`,
      action: '안내된 시간이 지난 뒤 다시 시도하세요. 자동 새로고침 간격을 늘리는 것도 방법이에요.',
    },
    OFFLINE: {
      title: '오프라인',
      explain: () => '이 기기가 인터넷에 연결되어 있지 않아요.',
      action: 'Wi-Fi나 네트워크 연결을 확인한 뒤 다시 시도하세요.',
    },
    SCHEMA_CHANGED: {
      title: '응답 형식 변경',
      explain: (e) => `응답에서 예상한 필드를 찾지 못했어요: ${(e.fields || []).join(', ')}`,
      action: '다시 시도로는 해결되지 않아요. 데이터 소스 문서에서 형식 변경을 확인하고 데이터셋의 필드 경로를 고치세요.',
    },
    NO_DATA: {
      title: '값 없음',
      explain: (e) => `응답 형식은 그대로지만 데이터 소스가 이번에는 값을 비워 보냈어요 (${e.field} = null).`,
      action: '관측 장비나 집계가 잠시 멈춘 경우가 많아요. 몇 분 뒤 다시 시도하세요.',
    },
    HTTP_ERROR: {
      title: '서버 오류',
      explain: (e) => `데이터 소스가 HTTP ${e.status} 상태로 응답했어요.`,
      action: '잠시 뒤 다시 시도하세요.',
    },
    NETWORK_ERROR: {
      title: '연결 실패',
      explain: () => '인터넷은 연결되어 있지만 데이터 소스에 접속하지 못했어요.',
      action: '잠시 뒤 다시 시도하세요. 계속되면 데이터 소스 주소가 바뀌었는지 확인하세요.',
    },
  };

  class SourceError extends Error {
    constructor(code, extra) {
      super(code);
      this.code = code;
      Object.assign(this, extra || {});
      const def = ERRORS[code];
      this.message = def ? def.explain(this) : code;
    }
  }

  // ---------- 시간 (기준 시간대 Asia/Seoul) ----------
  function kstParts(date) {
    const fmt = new Intl.DateTimeFormat('en-CA', {
      timeZone: TIMEZONE, year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
    });
    const p = {};
    fmt.formatToParts(date).forEach((x) => { p[x.type] = x.value; });
    return p;
  }

  // 일별 기록의 고유키: 조회 시각을 Asia/Seoul로 바꾼 날짜 (UTC 날짜가 아님)
  function kstDateKey(date) {
    const p = kstParts(date);
    return `${p.year}-${p.month}-${p.day}`;
  }

  function kstStamp(date) {
    const p = kstParts(date);
    return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:${p.second}+09:00`;
  }

  function roundTo(n, decimals) {
    const f = Math.pow(10, decimals);
    return Math.round(n * f) / f;
  }

  // 'current.pm2_5', 'rates.KRW', 'items[0].value' 같은 경로로 값 꺼내기
  function getPath(obj, path) {
    if (!path) return undefined;
    const keys = path.replace(/\[(\d+)\]/g, '.$1').split('.').filter(Boolean);
    let cur = obj;
    for (const k of keys) {
      if (cur === null || typeof cur !== 'object' || !(k in cur)) return undefined;
      cur = cur[k];
    }
    return cur;
  }

  // ---------- 데이터셋 정의 검사 (관리 화면에서 저장 전에 사용) ----------
  function validateDataset(ds) {
    const problems = [];
    if (!ds.id || !/^[a-z0-9-]{2,40}$/.test(ds.id)) problems.push('ID는 영문 소문자·숫자·하이픈 2~40자');
    if (!ds.name) problems.push('이름이 비어 있어요');
    if (!/^https:\/\//.test(ds.url || '')) problems.push('주소는 https:// 로 시작해야 해요');
    if (/[?&](api[_-]?key|key|token|secret|servicekey|access_token)=/i.test(ds.url || '')) problems.push('주소에 키·토큰 같은 비밀값이 있어요. 키가 필요 없는 공개 API만 등록하세요');
    const m = ds.map || {};
    if (!m.value) problems.push('값 경로가 비어 있어요');
    if (!m.time) problems.push('출처 시각 경로가 비어 있어요');
    if (!['local-kst', 'unix', 'unix-ms', 'auto'].includes(m.timeFormat)) problems.push('시각 형식을 골라 주세요');
    if (!m.unit && !ds.unitText) problems.push('단위 경로나 단위 글자 중 하나는 있어야 해요');
    return problems;
  }

  // ---------- 응답 검증 · 정규화 ----------
  function parseSourceTime(v, format) {
    if (format === 'unix') return typeof v === 'number' && Number.isFinite(v) ? v * 1000 : NaN;
    if (format === 'unix-ms') return typeof v === 'number' && Number.isFinite(v) ? v : NaN;
    if (typeof v !== 'string') return NaN;
    if (format === 'local-kst') {
      if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/.test(v)) return NaN;
      return Date.parse(`${v.length === 16 ? `${v}:00` : v}+09:00`);
    }
    return Date.parse(v);
  }

  function normalize(raw, ds) {
    // 최상위가 객체 또는 배열인 JSON만 받음 (NOAA처럼 배열로 오는 소스도 있음)
    if (!raw || typeof raw !== 'object') {
      throw new SourceError('SCHEMA_CHANGED', { fields: ['(최상위 JSON)'] });
    }
    const m = ds.map;
    const fields = [];

    const value = getPath(raw, m.value);
    // 필드는 그대로 있는데 값만 null: 형식 변경이 아니라 소스가 이번에 값을 비워 보낸 것
    if (value === null) throw new SourceError('NO_DATA', { field: m.value });
    if (typeof value !== 'number' || !Number.isFinite(value)) fields.push(m.value);

    const timeRaw = getPath(raw, m.time);
    const timeMs = parseSourceTime(timeRaw, m.timeFormat);
    if (Number.isNaN(timeMs)) fields.push(m.time);

    let unit = ds.unitText || '';
    if (m.unit) {
      const u = getPath(raw, m.unit);
      if (typeof u !== 'string' || !u) fields.push(m.unit);
      else unit = u;
    }

    let sourceTimezone = null;
    if (m.timezone) {
      sourceTimezone = getPath(raw, m.timezone);
      if (typeof sourceTimezone !== 'string') fields.push(m.timezone);
    }

    if (fields.length) throw new SourceError('SCHEMA_CHANGED', { fields });

    return {
      value: roundTo(value, ds.decimals ?? 2),
      unit,
      sourceTime: kstStamp(new Date(timeMs)), // 출처 시각을 기준 시간대로 표기
      sourceTimeRaw: timeRaw,                  // 원본 그대로 (대조용)
      sourceTimezone,
    };
  }

  // ---------- 호출 ----------
  // transport(url, { signal }) 는 fetch 와 같은 모양. 실패 재현 때는 합성 fixture로 바꿔 끼웁니다.
  async function fetchDataset(ds, transport, opts) {
    const o = opts || {};
    const timeoutMs = o.timeoutMs || TIMEOUT_MS;
    const now = o.now || (() => new Date());
    const isOnline = o.isOnline || (() => true);

    if (!isOnline()) throw new SourceError('OFFLINE');

    const ctrl = new AbortController();
    const started = Date.now();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      let res;
      try {
        res = await transport(ds.url, { signal: ctrl.signal, cache: 'no-store' });
      } catch (err) {
        if (ctrl.signal.aborted) throw new SourceError('TIMEOUT', { timeoutMs });
        if (!isOnline()) throw new SourceError('OFFLINE');
        throw new SourceError('NETWORK_ERROR', { detail: String(err && err.message) });
      }

      const header = (name) => (res.headers && typeof res.headers.get === 'function' ? res.headers.get(name) : null);
      if (res.status === 401 || res.status === 403) throw new SourceError('AUTH_REJECTED', { status: res.status });
      if (res.status === 429) throw new SourceError('RATE_LIMITED', { status: 429, retryAfter: header('Retry-After') });
      if (!res.ok) throw new SourceError('HTTP_ERROR', { status: res.status });

      let text;
      try {
        text = await res.text();
      } catch (err) {
        if (ctrl.signal.aborted) throw new SourceError('TIMEOUT', { timeoutMs });
        throw new SourceError('NETWORK_ERROR', { detail: String(err && err.message) });
      }

      let raw;
      try {
        raw = JSON.parse(text);
      } catch (err) {
        throw new SourceError('SCHEMA_CHANGED', { fields: ['(JSON이 아닌 응답)'] });
      }

      const normalized = normalize(raw, ds);
      const at = now();
      return { raw, normalized, fetchedAt: kstStamp(at), dateKey: kstDateKey(at), ms: Date.now() - started };
    } finally {
      clearTimeout(timer);
    }
  }

  // 성공 결과 → 저장할 일별 기록 한 건 (원본 응답 포함: 저장값·화면값과 대조용)
  function toRecord(ds, result) {
    return {
      date: result.dateKey,
      datasetId: ds.id,
      fetchedAt: result.fetchedAt,
      sourceUrl: ds.url,
      sourceTime: result.normalized.sourceTime,
      sourceTimeRaw: result.normalized.sourceTimeRaw,
      value: result.normalized.value,
      unit: result.normalized.unit,
      timezone: TIMEZONE,
      raw: result.raw,
    };
  }

  // ---------- 일별 기록 ----------
  // 규칙: 같은 Asia/Seoul 날짜면 그날 기록을 최신 성공값으로 덮어쓰고(runs +1), 다른 날짜면 새로 추가.
  function upsertDaily(records, rec) {
    const prev = records.find((r) => r.date === rec.date);
    const others = records.filter((r) => r.date !== rec.date);
    const merged = { ...rec, runs: prev ? (prev.runs || 1) + 1 : 1 };
    return [...others, merged].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  }

  function daysBetween(a, b) {
    return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000);
  }

  // 변화 = 뒤 날짜 값 − 앞 날짜 값. 조회 날짜 오름차순. 소수 자릿수는 데이터셋 설정을 따름.
  function withChanges(records, decimals) {
    const d = decimals ?? 2;
    const sorted = [...records].sort((a, b) => (a.date < b.date ? -1 : 1));
    return sorted.map((r, i) => {
      if (i === 0) return { ...r, change: null };
      const p = sorted[i - 1];
      return { ...r, change: { from: p.date, fromValue: p.value, delta: roundTo(r.value - p.value, d), gapDays: daysBetween(p.date, r.date) } };
    });
  }

  // ---------- 관측 상태 전이 ----------
  // 성공: fresh / error_code none / 마지막 정상값 교체
  // 실패: 마지막 정상값은 그대로 두고 stale 표시 (정상값이 한 번도 없었으면 none)
  function nextStatus(prev, outcome) {
    const lastGood = prev ? prev.lastGood : null;
    if (outcome.ok) {
      return { freshness: 'fresh', errorCode: 'none', error: null, lastGood: outcome.record, checkedAt: outcome.record.fetchedAt };
    }
    return {
      freshness: 'stale', // 계약상 실패는 항상 stale (정상값이 없으면 화면은 '값 없음' 안내)
      errorCode: outcome.error.code,
      error: { code: outcome.error.code, message: outcome.error.message, retryAfter: outcome.error.retryAfter || null },
      lastGood,
      checkedAt: outcome.checkedAt,
    };
  }

  // ---------- T04 공개 fixture 재생 (합성 평가 상태 · 실제 기록과 분리) ----------
  // 화면에 보이는 error_code는 과제 계약 어휘를 씁니다. 내부 코드는 더 자세한 설명용입니다.
  const CONTRACT_CODE = {
    TIMEOUT: 'timeout', AUTH_REJECTED: 'auth', RATE_LIMITED: 'rate_limit', OFFLINE: 'offline',
    NETWORK_ERROR: 'offline', SCHEMA_CHANGED: 'schema_error', NO_DATA: 'schema_error', HTTP_ERROR: 'schema_error',
  };
  const contractCode = (code) => CONTRACT_CODE[code] || code;
  const T04_FILES = ['normal-d1-a', 'normal-d1-b', 'normal-d2', 'timeout', 'auth-401', 'rate-429', 'offline', 'schema-break', 'recover-d2'];
  const T04_SEQ = {
    baseline: ['T04-NORMAL-D1-A', 'T04-NORMAL-D1-B'],
    success: ['T04-NORMAL-D1-A', 'T04-NORMAL-D1-B', 'T04-NORMAL-D2'],
    failures: ['T04-TIMEOUT', 'T04-AUTH-401', 'T04-RATE-429', 'T04-OFFLINE', 'T04-SCHEMA-BREAK'],
    recovery: ['T04-NORMAL-D1-A', 'T04-NORMAL-D1-B', 'T04-TIMEOUT'],
    retry: 'T04-RECOVER-D2',
  };
  const READING_KEYS = ['signal_id', 'normalized_value', 'unit', 'source_name', 'source_url', 'source_time', 'fetched_at', 'record_timezone', 'record_date'];

  // 정규화 응답 검사: 문제가 없으면 null, 있으면 이유
  function validateReading(r) {
    if (!r || typeof r !== 'object' || Array.isArray(r)) return '응답이 객체가 아님';
    const keys = Object.keys(r).sort();
    if (keys.join() !== [...READING_KEYS].sort().join()) return '필드 구성이 다름';
    if (typeof r.signal_id !== 'string' || !/^[a-z0-9][a-z0-9._-]*$/.test(r.signal_id) || r.signal_id.length > 100) return 'signal_id 형식';
    if (typeof r.normalized_value !== 'number' || !Number.isFinite(r.normalized_value)) return 'normalized_value가 숫자가 아님';
    if (typeof r.unit !== 'string' || !r.unit.trim() || typeof r.source_name !== 'string' || !r.source_name.trim()) return 'unit·source_name 비어 있음';
    if (typeof r.source_url !== 'string' || !/^https:\/\//.test(r.source_url)) return 'source_url이 https가 아님';
    if (r.source_time !== null && Number.isNaN(Date.parse(r.source_time))) return 'source_time 형식';
    if (Number.isNaN(Date.parse(r.fetched_at))) return 'fetched_at 형식';
    if (r.record_timezone !== TIMEZONE) return 'record_timezone이 Asia/Seoul이 아님';
    if (r.record_date !== kstDateKey(new Date(r.fetched_at))) return 'record_date가 fetched_at의 KST 날짜와 다름';
    return null;
  }

  function evalReset() {
    return { rows: [], lastGood: null, status: null, delta: null, steps: [] };
  }

  // fixture 한 개 적용. 성공 저장은 실제 조회와 같은 upsertDaily · withChanges 를 씁니다.
  function evalApply(state, fx) {
    const t = fx.transport || {};
    let code = null;
    if (t.mode === 'timeout' || (t.delay_ms != null && t.deadline_ms != null && t.delay_ms > t.deadline_ms)) code = 'TIMEOUT';
    else if (t.mode === 'offline') code = 'OFFLINE';
    else if (t.status === 401 || t.status === 403) code = 'AUTH_REJECTED';
    else if (t.status === 429) code = 'RATE_LIMITED';
    else if (!(t.status >= 200 && t.status < 300)) code = 'HTTP_ERROR';
    const why = code ? null : validateReading(fx.payload);
    if (why) code = 'SCHEMA_CHANGED';

    let rows = state.rows;
    let lastGood = state.lastGood;
    let status;
    if (!code) {
      const p = fx.payload;
      const prev = rows.find((r) => r.date === p.record_date);
      lastGood = {
        recordId: prev ? prev.recordId : `${p.signal_id}-${p.record_date}`,
        date: p.record_date, value: p.normalized_value, unit: p.unit,
        sourceName: p.source_name, sourceUrl: p.source_url, sourceTime: p.source_time,
        fetchedAt: p.fetched_at, timezone: p.record_timezone,
      };
      rows = upsertDaily(rows, lastGood);
      status = { freshness: 'fresh', error_code: 'none' };
    } else {
      status = { freshness: 'stale', error_code: CONTRACT_CODE[code] };
    }

    // 전일 대비: 마지막 정상 행과 그 앞 날짜 행 (단위가 다르면 계산하지 않음)
    const cur = lastGood ? withChanges(rows, 6).find((r) => r.date === lastGood.date) : null;
    const prevRow = cur && cur.change ? rows.find((r) => r.date === cur.change.from) : null;
    const delta = cur && cur.change && prevRow && prevRow.unit === cur.unit ? cur.change.delta : null;

    const exp = fx.expected || {};
    const checks = [
      ['freshness', status.freshness, exp.freshness],
      ['error_code', status.error_code, exp.error_code],
      ['row_count', rows.length, exp.row_count],
      ['stored_value', lastGood ? lastGood.value : null, exp.stored_value],
      ['delta', delta == null ? null : Math.abs(delta), exp.delta],
    ];
    if (exp.record_date) checks.push(['record_date', lastGood && lastGood.date, exp.record_date]);
    if (exp.same_record_id_as) {
      const ref = state.steps.find((s) => s.id === exp.same_record_id_as);
      checks.push(['same_record_id', lastGood && lastGood.recordId, ref ? ref.recordId : '(앞 단계 없음)']);
    }
    const step = {
      id: fx.fixture_id, virtualNow: fx.virtual_now, status, reason: why,
      rowCount: rows.length, storedValue: lastGood ? lastGood.value : null, unit: lastGood ? lastGood.unit : null,
      delta, recordId: lastGood ? lastGood.recordId : null,
      retryAfter: t.headers && t.headers['retry-after'] ? Number(t.headers['retry-after']) : null,
      checks: checks.map(([k, actual, expected]) => ({ k, actual, expected, ok: actual === expected })),
    };
    step.pass = step.checks.every((c) => c.ok);
    return { rows, lastGood, status, delta, steps: [...state.steps, step] };
  }

  // 여러 fixture를 reset 뒤 차례로 재생
  function evalRun(byId, ids, from) {
    return ids.reduce((s, id) => {
      if (!byId[id]) throw new Error(`fixture 없음: ${id}`);
      return evalApply(s, byId[id]);
    }, from || evalReset());
  }

  // ---------- 합성 fixture → transport ----------
  function fixtureTransport(fixture) {
    const r = fixture.response || {};
    return (url, init) => new Promise((resolve, reject) => {
      if (r.offline) { reject(new TypeError('Failed to fetch (synthetic offline)')); return; }
      if (r.hang) {
        const signal = init && init.signal;
        if (signal) signal.addEventListener('abort', () => reject(new Error('aborted (synthetic hang)')));
        return;
      }
      const body = typeof r.body === 'string' ? r.body : JSON.stringify(r.body);
      const headers = r.headers || {};
      resolve({
        ok: r.status >= 200 && r.status < 300,
        status: r.status,
        headers: { get: (k) => (k in headers ? headers[k] : null) },
        text: async () => body,
      });
    });
  }

  // ---------- 지진 응답(USGS GeoJSON) 정리: 지역별 · 규모별 · 최대 규모 ----------
  // 화면의 대표값(metadata.count)과 같은 응답의 features 목록에서 계산합니다.
  const REGION_ALIAS = { CA: 'California', NV: 'Nevada', MX: 'Mexico', 'B.C.': 'Mexico' };
  // 규모 구간별 색: 갈색 한 계열, 연한 색 → 진한 색 (바다·땅 바탕과 3:1 이상)
  const MAG_COLORS = [[4, '#a8743f'], [5, '#82502a'], [6, '#5c3119'], [Infinity, '#2e1a12']];
  const magColor = (m) => MAG_COLORS.find(([max]) => (typeof m === 'number' ? m : 2.5) < max)[1];
  const MAG_BANDS = [
    { label: '2.5 ~ 3.9', min: -Infinity, max: 4 },
    { label: '4.0 ~ 4.9', min: 4, max: 5 },
    { label: '5.0 ~ 5.9', min: 5, max: 6 },
    { label: '6.0 이상', min: 6, max: Infinity },
  ];

  // 지역명 한글 표기 (USGS 원문 → 한글). 사전에 없으면 원문 그대로 둡니다 (지어내지 않음).
  const REGION_KO = {
    // 미국
    Alaska: '알래스카', California: '캘리포니아', Nevada: '네바다', Hawaii: '하와이', Idaho: '아이다호', Utah: '유타',
    Montana: '몬태나', Wyoming: '와이오밍', Oklahoma: '오클라호마', Texas: '텍사스', Washington: '워싱턴주', Oregon: '오리건',
    'New Mexico': '뉴멕시코', Arizona: '애리조나', Colorado: '콜로라도', Kansas: '캔자스', Arkansas: '아칸소', Tennessee: '테네시',
    'Puerto Rico': '푸에르토리코', 'U.S. Virgin Islands': '미국령 버진아일랜드', 'British Virgin Islands': '영국령 버진아일랜드',
    Guam: '괌', 'Northern Mariana Islands': '북마리아나 제도', 'American Samoa': '아메리칸사모아',
    // 아시아·태평양
    Japan: '일본', 'South Korea': '대한민국', 'North Korea': '북한', China: '중국', Taiwan: '대만', Russia: '러시아', Mongolia: '몽골',
    Philippines: '필리핀', Indonesia: '인도네시아', 'Timor Leste': '동티모르', Malaysia: '말레이시아', Myanmar: '미얀마',
    India: '인도', Nepal: '네팔', Pakistan: '파키스탄', Afghanistan: '아프가니스탄', Tajikistan: '타지키스탄', Kyrgyzstan: '키르기스스탄',
    Kazakhstan: '카자흐스탄', Uzbekistan: '우즈베키스탄', Iran: '이란', Iraq: '이라크', Turkey: '튀르키예', 'Türkiye': '튀르키예',
    'Papua New Guinea': '파푸아뉴기니', 'Solomon Islands': '솔로몬 제도', Vanuatu: '바누아투', Fiji: '피지', Tonga: '통가', Samoa: '사모아',
    'New Caledonia': '뉴칼레도니아', 'Wallis and Futuna': '왈리스 푸투나', 'New Zealand': '뉴질랜드', Australia: '호주',
    'Mariana Islands': '마리아나 제도', 'Kermadec Islands': '케르마데크 제도', 'Fiji Islands': '피지 제도',
    "D'Entrecasteaux Islands": '당트르카스토 제도', 'Macquarie Island': '매쿼리섬', 'Kuril Islands': '쿠릴 열도',
    // 아메리카
    Canada: '캐나다', Mexico: '멕시코', Guatemala: '과테말라', 'El Salvador': '엘살바도르', Honduras: '온두라스', Nicaragua: '니카라과',
    'Costa Rica': '코스타리카', Panama: '파나마', Colombia: '콜롬비아', Venezuela: '베네수엘라', Ecuador: '에콰도르', Peru: '페루',
    Bolivia: '볼리비아', Chile: '칠레', Argentina: '아르헨티나', Brazil: '브라질', Cuba: '쿠바', Jamaica: '자메이카', Haiti: '아이티',
    'Dominican Republic': '도미니카 공화국', 'Antigua and Barbuda': '앤티가 바부다', 'Saint Eustatius and Saba': '신트외스타티위스·사바',
    'Galapagos Islands': '갈라파고스 제도', 'Easter Island': '이스터섬',
    // 유럽·아프리카·기타
    Greece: '그리스', Italy: '이탈리아', Iceland: '아이슬란드', Portugal: '포르투갈', Spain: '스페인', Algeria: '알제리', Morocco: '모로코',
    Somalia: '소말리아', Ethiopia: '에티오피아', Kenya: '케냐', Tanzania: '탄자니아',
    'South Sandwich Islands': '사우스샌드위치 제도', 'Prince Edward Islands': '프린스에드워드 제도', 'Antarctic Peninsula': '남극반도',
    'Mid-Atlantic Ridge': '대서양 중앙 해령', 'East Pacific Rise': '동태평양 해팽', 'West Chile Rise': '서칠레 해팽',
    'Indian Ridge': '인도양 해령', 'Pacific-Antarctic Ridge': '태평양-남극 해령',
  };
  const DIR_KO = { north: '북쪽', south: '남쪽', east: '동쪽', west: '서쪽', northeast: '북동쪽', northwest: '북서쪽', southeast: '남동쪽', southwest: '남서쪽' };
  const SIDE_KO = { northern: '북부', southern: '남부', central: '중부', eastern: '동부', western: '서부', southeast: '남동', southwest: '남서', northeast: '북동', northwest: '북서' };

  // "Alaska" → "알래스카", "south of the Fiji Islands" → "피지 제도 남쪽", "Tonga region" → "통가 부근",
  // "northern Mid-Atlantic Ridge" → "대서양 중앙 해령 북부". 모르면 null
  function regionKo(name) {
    if (typeof name !== 'string') return null;
    const n = name.trim();
    if (REGION_KO[n]) return REGION_KO[n];
    let m = n.match(/^(north|south|east|west|northeast|northwest|southeast|southwest) of (?:the )?(.+)$/i);
    if (m) { const base = regionKo(m[2]); return base ? `${base} ${DIR_KO[m[1].toLowerCase()]}` : null; }
    m = n.match(/^(.+) region$/i);
    if (m) { const base = regionKo(m[1]); return base ? `${base} 부근` : null; }
    m = n.match(/^(off|near) the (?:east |west |north |south )?coast of (.+)$/i);
    if (m) { const base = regionKo(m[2]); return base ? `${base} 앞바다` : null; }
    m = n.match(/^(northern|southern|central|eastern|western|southeast|southwest|northeast|northwest) (.+)$/i);
    if (m) { const base = regionKo(m[2]); return base ? `${base} ${SIDE_KO[m[1].toLowerCase()]}` : null; }
    return null;
  }

  // "12 km NNE of Pāhala, Hawaii" → "Hawaii", "Kermadec Islands region" → 그대로
  function regionOf(place) {
    if (typeof place !== 'string' || !place.trim()) return '위치 미상';
    const parts = place.split(',').map((s) => s.trim()).filter(Boolean);
    const last = parts[parts.length - 1];
    return REGION_ALIAS[last] || last;
  }

  function quakeBreakdown(raw) {
    const feats = raw && Array.isArray(raw.features) ? raw.features : null;
    if (!feats) return null;
    const regionMap = new Map();
    const bands = MAG_BANDS.map((b) => ({ label: b.label, count: 0 }));
    let strongest = null;
    for (const f of feats) {
      const p = (f && f.properties) || {};
      const region = regionOf(p.place);
      regionMap.set(region, (regionMap.get(region) || 0) + 1);
      const mag = typeof p.mag === 'number' ? p.mag : null;
      if (mag !== null) {
        const i = MAG_BANDS.findIndex((b) => mag >= b.min && mag < b.max);
        bands[i].count += 1;
        if (!strongest || mag > strongest.mag) {
          strongest = { mag, place: p.place || '위치 미상', time: typeof p.time === 'number' ? kstStamp(new Date(p.time)) : null };
        }
      }
    }
    const regions = [...regionMap].map(([name, count]) => ({ name, count }))
      .sort((a, b) => (a.name === '위치 미상') - (b.name === '위치 미상') || b.count - a.count || a.name.localeCompare(b.name));
    const count = raw.metadata ? raw.metadata.count : null;
    return { total: feats.length, count, matches: feats.length === count, regions, bands, strongest };
  }

  // ---------- 지역 묶음 (지진 좌표 [경도, 위도]로 나눔: 이름 표기가 달라도 정확) ----------
  const ZONES = [
    { id: 'all', label: '전체', center: null },
    { id: 'east-asia', label: '동아시아', center: [135, 38] },
    { id: 'south-central-asia', label: '남·중앙아시아', center: [75, 30] },
    { id: 'oceania', label: '동남아·오세아니아', center: [150, -10] },
    { id: 'americas', label: '아메리카', center: [-110, 30] },
    { id: 'europe-africa', label: '유럽·중동·아프리카', center: [20, 30] },
    { id: 'other', label: '남극·대양', center: [0, -60] },
  ];
  function zoneOf(coord) {
    if (!Array.isArray(coord) || typeof coord[0] !== 'number' || typeof coord[1] !== 'number') return 'other';
    const lon = ((coord[0] + 540) % 360) - 180, lat = coord[1];
    if (lat < -60) return 'other';
    if (lat > 45 && (lon >= 165 || lon <= -130)) return 'americas'; // 알래스카·알류샨
    if (lon >= 100 && lon < 165 && lat >= 20) return 'east-asia';
    if (lon >= 60 && lon < 100 && lat >= 5) return 'south-central-asia';
    if ((lon >= 90 || lon <= -160) && lat < 20) return 'oceania';
    if (lon > -170 && lon <= -30) return 'americas';
    if (lon > -30 && lon < 60) return 'europe-africa';
    return 'other';
  }

  return {
    TIMEZONE, TIMEZONE_LABEL, TIMEOUT_MS, ERRORS, SourceError,
    kstDateKey, kstStamp, roundTo, getPath, validateDataset, normalize, fetchDataset,
    toRecord, upsertDaily, withChanges, nextStatus, fixtureTransport,
    CONTRACT_CODE, contractCode, T04_FILES, T04_SEQ, validateReading, evalReset, evalApply, evalRun,
    regionOf, regionKo, quakeBreakdown, ZONES, zoneOf, MAG_COLORS, magColor,
  };
});
