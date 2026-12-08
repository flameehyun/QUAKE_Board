// ===== 자동 테스트 (브라우저 tests/index.html 과 Node `node tests/run.js` 에서 같이 씀) =====
// 실제 데이터 소스는 부르지 않습니다. 모두 합성 데이터와 모의 시계(mock clock)를 씁니다.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.CoreTests = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  // 합성 데이터셋 + 합성 정상 응답 (실제 소스 아님)
  const DS = {
    id: 'synthetic-test',
    name: '합성 테스트 데이터셋',
    url: 'https://example.invalid/synthetic',
    map: { value: 'current.reading', time: 'current.time', timeFormat: 'local-kst', unit: 'current_units.reading', timezone: 'timezone' },
    decimals: 1,
  };
  const okFixture = (reading) => ({
    response: {
      status: 200,
      body: { timezone: 'Asia/Seoul', current_units: { reading: 'unit-x' }, current: { time: '2000-01-01T09:00', reading } },
    },
  });

  async function run(Core, failureFixtures, t04) {
    const results = [];
    const test = async (id, name, fn) => {
      try {
        const detail = await fn();
        results.push({ id, name, pass: true, detail: detail || '' });
      } catch (e) {
        results.push({ id, name, pass: false, detail: e.message });
      }
    };
    const eq = (a, b, what) => {
      if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${what}: 기대 ${JSON.stringify(b)}, 실제 ${JSON.stringify(a)}`);
    };

    // --- 하루 1건 (모의 시계) ---
    await test('daily-same-day', '같은 KST 날짜 3회 성공 → 기록 1건, 다음 날짜 1회 → 2건', async () => {
      const clock = [
        '2026-12-07T15:10:00Z', // KST 12-08 00:10 (UTC 날짜는 12-07: 자정 경계 확인)
        '2026-12-08T03:00:00Z', // KST 12-08 12:00
        '2026-12-08T14:59:00Z', // KST 12-08 23:59
        '2026-12-08T15:01:00Z', // KST 12-09 00:01 → 다음 날짜
      ];
      let records = [];
      const counts = [];
      for (let i = 0; i < clock.length; i++) {
        const r = await Core.fetchDataset(DS, Core.fixtureTransport(okFixture(10 + i)), { now: () => new Date(clock[i]) });
        records = Core.upsertDaily(records, Core.toRecord(DS, r));
        counts.push(records.length);
      }
      eq(counts, [1, 1, 1, 2], '실행별 행 수');
      eq(records.map((r) => r.date), ['2026-12-08', '2026-12-09'], '날짜 키');
      eq(records[0].runs, 3, '같은 날짜 실행 횟수');
      eq(records[0].value, 12, '같은 날짜는 최신 성공값으로 갱신');
      return `행 수 ${counts.join(' → ')} · 날짜 ${records.map((r) => r.date).join(', ')}`;
    });

    // --- 실패 다섯 유형 ---
    for (const fx of failureFixtures) {
      await test(`fail-${fx.id}`, `합성 fixture '${fx.label}' → ${fx.expect}`, async () => {
        const opts = { timeoutMs: 300 };
        if (fx.response.offline) opts.isOnline = () => false;
        try {
          await Core.fetchDataset(DS, Core.fixtureTransport(fx), opts);
        } catch (e) {
          eq(e.code, fx.expect, '오류 코드');
          if (!Core.ERRORS[e.code].action) throw new Error('다음 조치 문구 없음');
          return e.message;
        }
        throw new Error('실패해야 하는데 성공함');
      });
    }

    // --- 마지막 정상값 유지 · stale · 복구 ---
    await test('status-keep-last-good', '실패 뒤 마지막 정상값 유지 + stale, 성공하면 fresh/none 복구', async () => {
      const r = await Core.fetchDataset(DS, Core.fixtureTransport(okFixture(7.4)), { now: () => new Date('2026-12-08T01:00:00Z') });
      let st = Core.nextStatus(null, { ok: true, record: Core.toRecord(DS, r) });
      eq([st.freshness, st.errorCode], ['fresh', 'none'], '첫 성공');
      for (const fx of failureFixtures) {
        const opts = { timeoutMs: 300 };
        if (fx.response.offline) opts.isOnline = () => false;
        try { await Core.fetchDataset(DS, Core.fixtureTransport(fx), opts); } catch (e) {
          st = Core.nextStatus(st, { ok: false, error: e, checkedAt: 'x' });
        }
        eq([st.freshness, st.errorCode, st.lastGood && st.lastGood.value], ['stale', fx.expect, 7.4], `${fx.id} 뒤 상태`);
      }
      const r2 = await Core.fetchDataset(DS, Core.fixtureTransport(okFixture(8.1)), { now: () => new Date('2026-12-09T01:00:00Z') });
      st = Core.nextStatus(st, { ok: true, record: Core.toRecord(DS, r2) });
      eq([st.freshness, st.errorCode, st.lastGood.value], ['fresh', 'none', 8.1], '복구');
      return '5개 실패 모두 마지막 정상값 7.4 유지 · 복구 후 8.1 fresh';
    });

    // --- 정상 응답: 원본 = 저장값 ---
    await test('raw-equals-stored', '정상 응답의 원본 값·단위·시각이 저장값과 일치', async () => {
      const r = await Core.fetchDataset(DS, Core.fixtureTransport(okFixture(23.45)), { now: () => new Date('2026-12-08T01:00:00Z') });
      const rec = Core.toRecord(DS, r);
      eq(rec.value, Core.roundTo(rec.raw.current.reading, 1), '값');
      eq(rec.unit, rec.raw.current_units.reading, '단위');
      eq(rec.sourceTimeRaw, rec.raw.current.time, '출처 시각 원본');
      eq(rec.sourceTime, '2000-01-01T09:00:00+09:00', '출처 시각 KST 표기');
      return `원본 ${rec.raw.current.reading} → 저장 ${rec.value} ${rec.unit}`;
    });

    // --- 전일 대비 재계산 ---
    await test('change-recalc', '두 날짜 기록의 전일 대비 = 뒤 값 − 앞 값', async () => {
      const rows = Core.withChanges([
        { date: '2026-12-09', value: 1320.1 },
        { date: '2026-12-08', value: 1317.64 },
      ], 2);
      eq(rows.map((r) => r.date), ['2026-12-08', '2026-12-09'], '날짜순 정렬');
      eq(rows[1].change.delta, 2.46, '변화값');
      eq(rows[1].change.gapDays, 1, '날짜 차이');
      return '1320.1 − 1317.64 = 2.46';
    });

    // --- 배열 응답 · 밀리초 시각 · 값 없음 ---
    await test('array-and-ms', '배열로 오는 응답(NOAA형)과 밀리초 시각(USGS형)을 읽고, null 값은 NO_DATA로 구분', async () => {
      const arrDs = { ...DS, map: { value: '[0].speed', time: '[0].time_tag', timeFormat: 'auto', unit: null, timezone: null }, unitText: 'km/s', decimals: 0 };
      const a = await Core.fetchDataset(arrDs, Core.fixtureTransport({ response: { status: 200, body: [{ speed: 476.4, time_tag: '2000-01-01T00:00:00Z' }] } }));
      eq([a.normalized.value, a.normalized.unit, a.normalized.sourceTime], [476, 'km/s', '2000-01-01T09:00:00+09:00'], 'UTC → KST');
      const msDs = { ...DS, map: { value: 'metadata.count', time: 'metadata.generated', timeFormat: 'unix-ms', unit: null, timezone: null }, unitText: '건', decimals: 0 };
      const b = await Core.fetchDataset(msDs, Core.fixtureTransport({ response: { status: 200, body: { metadata: { count: 49, generated: 946684800000 } } } }));
      eq([b.normalized.value, b.normalized.sourceTime], [49, '2000-01-01T09:00:00+09:00'], '밀리초 시각');
      try {
        await Core.fetchDataset(arrDs, Core.fixtureTransport({ response: { status: 200, body: [{ speed: null, time_tag: '2000-01-01T00:00:00Z' }] } }));
        throw new Error('null 값인데 성공함');
      } catch (e) { eq(e.code, 'NO_DATA', 'null 값 오류 코드'); }
      return '476 km/s · 49건 · null → NO_DATA';
    });

    // --- 지역별 · 규모별 정리 (합성 GeoJSON) ---
    await test('quake-breakdown', '지진 응답의 지역별·규모별 정리 합계가 대표값(metadata.count)과 같음', async () => {
      const q = (place, mag) => ({ properties: { place, mag, time: 946684800000 } });
      const raw = { metadata: { count: 5, generated: 946684800000 }, features: [
        q('10 km N of Town A, Alaska', 2.7), q('5 km W of Town B, Alaska', 4.2),
        q('3 km S of Town C, CA', 3.1), q('Synthetic Islands region', 6.3), q(null, 5.0),
      ] };
      const bd = Core.quakeBreakdown(raw);
      eq(bd.regions, [{ name: 'Alaska', count: 2 }, { name: 'California', count: 1 }, { name: 'Synthetic Islands region', count: 1 }, { name: '위치 미상', count: 1 }], '지역별');
      eq(bd.bands.map((b) => b.count), [2, 1, 1, 1], '규모별');
      eq([bd.total, bd.matches, bd.strongest.mag, bd.strongest.time], [5, true, 6.3, '2000-01-01T09:00:00+09:00'], '합계·최대');
      eq(Core.quakeBreakdown({ metadata: { count: 6 }, features: raw.features }).matches, false, '개수 불일치 감지');
      return '지역 4곳 · 규모 2/1/1/1 · 합계 5 = count 5';
    });

    // --- 지역 묶음 (좌표) ---
    await test('zone-of', '지진 좌표로 지역 묶음 분류 (도쿄·알래스카·인도·피지·칠레·튀르키예·남극)', async () => {
      const pts = [[139.7, 35.7], [-150, 61], [77, 28], [178, -18], [-71, -33], [35, 39], [10, -70]];
      const got = pts.map(Core.zoneOf);
      eq(got, ['east-asia', 'americas', 'south-central-asia', 'oceania', 'americas', 'europe-africa', 'other'], '분류');
      return got.join(' · ');
    });

    // --- 지역명 한글 표기 ---
    await test('region-ko', '지역명 한글 표기: 사전·방향·부근 처리, 모르는 지역은 원문 유지(null)', async () => {
      const got = ['Alaska', 'south of the Fiji Islands', 'Tonga region', 'northern Mid-Atlantic Ridge', 'Synthetic Land'].map(Core.regionKo);
      eq(got, ['알래스카', '피지 제도 남쪽', '통가 부근', '대서양 중앙 해령 북부', null], '변환 결과');
      return got.map(String).join(' · ');
    });

    // --- 비밀값 차단 ---
    await test('no-secret-url', '주소에 키·토큰이 있는 데이터셋은 등록 거부', async () => {
      const bad = { ...DS, url: 'https://example.com/api?serviceKey=abc' };
      const problems = Core.validateDataset(bad);
      if (!problems.some((p) => p.includes('비밀값'))) throw new Error('거부하지 않음');
      return problems.find((p) => p.includes('비밀값'));
    });

    // ----- T04 공개 fixture (과제 공개 자산, 해시 대조 후 원본 그대로 사용) -----
    if (t04) {
      const fail = (s) => s.steps.filter((x) => !x.pass).map((x) => `${x.id}: ${x.checks.filter((c) => !c.ok).map((c) => `${c.k}=${c.actual}(기대 ${c.expected})`).join(', ')}`).join(' / ');
      await test('t04-success', 'T04 정상·일별 저장: D1-A → D1-B(같은 행 갱신) → D2(새 행, 변화 15)', async () => {
        const s = Core.evalRun(t04, Core.T04_SEQ.success);
        if (s.steps.some((x) => !x.pass)) throw new Error(fail(s));
        return `행 ${s.rows.length}건 · 저장값 ${s.lastGood.value} · 변화 ${s.delta}`;
      });
      await test('t04-failures', 'T04 실패 5종: 각각 D1-A·D1-B 뒤 재생 → stale / 해당 error_code, 105와 행 1건 유지', async () => {
        return Core.T04_SEQ.failures.map((id) => {
          const s = Core.evalRun(t04, [...Core.T04_SEQ.baseline, id]);
          if (s.steps.some((x) => !x.pass)) throw new Error(fail(s));
          return s.status.error_code;
        }).join(', ');
      });
      await test('t04-recover', 'T04 오류 뒤 회복: TIMEOUT 뒤 RECOVER-D2 → fresh / none, 행 2건, 2026-08-25 새 행 1건, 120', async () => {
        const mid = Core.evalRun(t04, Core.T04_SEQ.recovery);
        if (mid.status.freshness !== 'stale' || mid.status.error_code !== 'timeout' || mid.rows.length !== 1 || mid.lastGood.value !== 105) throw new Error('복구 전 상태가 stale/timeout·1건·105가 아님');
        const s = Core.evalApply(mid, t04[Core.T04_SEQ.retry]);
        if (s.steps.some((x) => !x.pass)) throw new Error(fail(s));
        const added = s.rows.filter((r) => !mid.rows.some((m) => m.date === r.date));
        if (added.length !== 1 || added[0].date !== '2026-08-25') throw new Error(`새 행 ${added.length}건`);
        return `${s.status.freshness} / ${s.status.error_code} · 행 ${s.rows.length}건 · 변화 +${s.delta}`;
      });
    }

    return results;
  }

  return { run };
});
