// ===== 화면: 지진 수 한 데이터셋의 현재 값 · 지역별/규모별 정리 · 일별 기록 · 상태와 로그 =====
(function () {
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  const S = {
    registry: [],        // datasets.json
    publicRecords: {},   // data/records.json → records
    publicError: null,
    fixtures: [],        // fixtures/failures.json
    t04: {},             // fixtures/t04/*.json (과제 공개 자산)
    replay: null,
    view: {},            // 데이터셋별 화면 상태 { status, origin, loading, synthetic, lastCheck }
    selected: null,
    tab: 'records',
    zone: 'all',         // 지역 묶음 선택
    day: 'live',         // 날짜 보기: live 또는 저장된 기록 날짜
  };

  // ---------- 데이터셋 ----------
  // 화면은 등록부의 첫 번째 데이터셋(지진 수) 하나만 보여줍니다.
  function allDatasets() {
    return S.registry.slice(0, 1).map((d) => ({ ...d, origin: 'registry' }));
  }
  const getDs = (id) => allDatasets().find((d) => d.id === id);
  const publicRows = (id) => (S.publicRecords[id] || []);

  function viewOf(id) {
    if (!S.view[id]) {
      const saved = Store.status(id);
      const pub = publicRows(id);
      const latestPub = pub.length ? pub[pub.length - 1] : null;
      let lastGood = saved && saved.lastGood ? saved.lastGood : null;
      let origin = 'browser';
      if (latestPub && (!lastGood || latestPub.fetchedAt > lastGood.fetchedAt)) { lastGood = latestPub; origin = 'public'; }
      S.view[id] = { status: { freshness: 'none', errorCode: 'none', error: null, lastGood, checkedAt: null }, origin, loading: false, synthetic: null, lastCheck: 0 };
    }
    return S.view[id];
  }

  // ---------- 표시 형식 ----------
  const fmtNum = (n, d) => (typeof n === 'number' ? n.toFixed(d ?? 2) : '–');
  const fmtStamp = (s) => (s ? `${s.slice(0, 10)} ${s.slice(11, 19)} KST` : '–');
  const stampFromDisplay = (t) => (t && t.endsWith(' KST') ? `${t.slice(0, 10)}T${t.slice(11, 19)}+09:00` : null);
  const signed = (n, d) => `${n > 0 ? '+' : ''}${n.toFixed(d ?? 2)}`;

  function chip(freshness, loading) {
    if (loading) return '<span class="chip wait">조회 중</span>';
    const map = { fresh: ['fresh', '정상 fresh'], stale: ['stale', '오래된 값 stale'], none: ['none', '값 없음'] };
    const [cls, label] = map[freshness] || map.none;
    return `<span class="chip ${cls}">${label}</span>`;
  }

  // ---------- 조회 (실제 또는 합성 fixture) ----------
  async function check(id, fixture) {
    const ds = getDs(id);
    if (!ds) return;
    const v = viewOf(id);
    if (v.loading) return;
    v.loading = true;
    v.synthetic = fixture ? fixture.label : null;
    render();

    const transport = fixture ? Core.fixtureTransport(fixture) : (url, init) => fetch(url, init);
    const isOnline = fixture && fixture.response.offline ? () => false : () => navigator.onLine !== false;
    const started = Date.now();
    try {
      const result = await Core.fetchDataset(ds, transport, { isOnline });
      const rec = Core.toRecord(ds, result);
      v.status = Core.nextStatus(v.status, { ok: true, record: rec });
      v.origin = 'browser';
      if (!fixture) {
        Store.setStatus(id, { lastGood: rec });
        Store.setLocalRecords(id, Core.upsertDaily(Store.localRecords(id), rec));
      }
      Store.addLog(id, { at: rec.fetchedAt, mode: fixture ? `합성: ${fixture.label}` : '실제', code: 'none', ms: result.ms, text: `${rec.value} ${rec.unit} · 출처 시각 ${fmtStamp(rec.sourceTime)}` });
    } catch (err) {
      const e = err && err.code ? err : new Core.SourceError('NETWORK_ERROR', { detail: String(err && err.message) });
      v.status = Core.nextStatus(v.status, { ok: false, error: e, checkedAt: Core.kstStamp(new Date()) });
      Store.addLog(id, { at: Core.kstStamp(new Date()), mode: fixture ? `합성: ${fixture.label}` : '실제', code: e.code, ms: Date.now() - started, text: e.message });
    }
    v.loading = false;
    v.lastCheck = Date.now();
    render();
  }

  // ---------- 그리기 ----------
  // 지역별 · 규모별 정리 + 요약 타일: 화면 대표값과 같은 응답(마지막 정상값)의 features 목록에서 계산
  function renderBreakdown(v) {
    const lg = v.status.lastGood;
    const stale = v.status.freshness === 'stale';
    const bd = lg ? Core.quakeBreakdown(lg.raw) : null; // 요약 타일은 늘 지금 값

    // 날짜 보기: 저장된 일별 기록의 원본 응답으로 지구본·지역별·규모별만 다시 그림 (대표값·타일·일별 기록은 그대로)
    const days = (S.publicRecords[S.selected] || []).filter((r) => r.raw && Array.isArray(r.raw.features));
    if (S.day !== 'live' && !days.some((r) => r.date === S.day)) S.day = 'live';
    const past = S.day === 'live' ? null : days.find((r) => r.date === S.day);
    const src = past || lg;
    const vb = src ? Core.quakeBreakdown(src.raw) : null;
    $('dayBar').innerHTML = days.length ? `<span class="muted small">보는 날짜</span>
      <button type="button" class="zone-btn" data-day="live" aria-pressed="${!past}">지금 (실시간)</button>
      ${[...days].reverse().map((r) => `<button type="button" class="zone-btn" data-day="${esc(r.date)}" aria-pressed="${!!past && past.date === r.date}">${esc(r.date.slice(5))} 기록 <span class="n">${esc(r.value)}건</span></button>`).join('')}
      ${past ? `<span class="day-note">저장된 ${esc(past.date)} 기록(조회 ${esc(fmtStamp(past.fetchedAt))})을 보는 중이에요. 맨 위 숫자는 지금 값 그대로예요.</span>` : ''}` : '';
    document.querySelector('.globe-card').classList.toggle('is-past', !!past);
    $('globe-title').textContent = past ? `${past.date.slice(5)} 기록 · 지구 어디서` : '지금 지구 어디서';
    $('bdNote').textContent = past
      ? `저장된 ${past.date} 기록 · 조회 ${fmtStamp(past.fetchedAt)} 응답 기준`
      : lg ? `조회 ${fmtStamp(lg.fetchedAt)} 응답 기준${stale ? ' · 오래된 값 (stale)' : ''}` : '';
    $('breakdown').closest('.breakdown').classList.toggle('is-stale', stale && !past);
    document.querySelector('.summary').classList.toggle('is-stale', stale);
    window.Globe.update(vb ? src.raw : null, stale && !past, (p) => ({
      head: `M ${typeof p.mag === 'number' ? p.mag.toFixed(1) : '?'} · ${Core.regionKo(Core.regionOf(p.place)) || Core.regionOf(p.place)}`,
      place: p.place || '위치 미상',
      time: typeof p.time === 'number' ? fmtStamp(Core.kstStamp(new Date(p.time))) : '',
    }));

    const tile = (id, num, sub) => { $(id).textContent = num; $(`${id}Sub`) && ($(`${id}Sub`).textContent = sub || ''); };
    if (!bd && !vb) {
      ['tileMaxMag', 'tileTopRegion', 'tileM4'].forEach((id) => { $(id).textContent = '–'; });
      ['tileMaxPlace', 'tileTopRegionSub', 'tileM4Sub'].forEach((id) => { $(id).textContent = ''; });
      $('breakdown').innerHTML = '<p class="empty">아직 정상 응답이 없어요.</p>';
      return;
    }
    const ko = (n) => Core.regionKo(n) || n;
    // 요약 타일 (늘 지금 값)
    if (bd) {
    $('tileMaxMag').innerHTML = bd.strongest ? `<i class="mag-dot big" style="--q:${Core.magColor(bd.strongest.mag)}"></i>M ${bd.strongest.mag.toFixed(1)}` : '–';
    $('tileMaxPlace').textContent = bd.strongest ? `${Core.regionKo(Core.regionOf(bd.strongest.place)) ? `${Core.regionKo(Core.regionOf(bd.strongest.place))} · ` : ''}${bd.strongest.place} · ${fmtStamp(bd.strongest.time).slice(5)}` : '';
    const topR = bd.regions[0];
    tile('tileTopRegion', topR ? ko(topR.name) : '–', topR ? `${topR.name !== ko(topR.name) ? `${topR.name} · ` : ''}${topR.count}건 · 전체의 ${Math.round((topR.count / bd.total) * 100)}%` : '');
    const m4 = bd.bands.slice(1).reduce((s, b) => s + b.count, 0);
    tile('tileM4', `${m4}건`, `전체 ${bd.total}건 중 ${bd.total ? Math.round((m4 / bd.total) * 100) : 0}%`);
    }

    // 지역 묶음: 버튼(묶음별 건수) → 아래 막대와 지구본이 함께 바뀜. 요약 타일·대표값은 늘 전체
    const feats = Array.isArray(src.raw.features) ? src.raw.features : [];
    const zoneOfF = (f) => Core.zoneOf(f.geometry && f.geometry.coordinates);
    const zc = {};
    feats.forEach((f) => { const z = zoneOfF(f); zc[z] = (zc[z] || 0) + 1; });
    $('zoneBar').innerHTML = Core.ZONES.map((z) => {
      const n = z.id === 'all' ? feats.length : (zc[z.id] || 0);
      return `<button type="button" class="zone-btn" data-zone="${z.id}" aria-pressed="${S.zone === z.id}">${esc(z.label)} <span class="n">${n}</span></button>`;
    }).join('');
    window.Globe.setZone(S.zone, (Core.ZONES.find((z) => z.id === S.zone) || {}).center, zoneOfF);
    const zf = S.zone === 'all' ? feats : feats.filter((f) => zoneOfF(f) === S.zone);
    const zb = S.zone === 'all' ? vb : Core.quakeBreakdown({ metadata: { count: zf.length }, features: zf });
    const zLabel = (Core.ZONES.find((z) => z.id === S.zone) || {}).label;

    // 막대 (한 계열: 범례 없이 제목이 이름, 숫자는 글자색, 막대마다 마우스 설명)
    const rows = (items, max, total) => items.map((r) => `<li class="${r.cls || ''}" title="${esc(r.orig ? `${r.name} (USGS: ${r.orig})` : r.name)}: ${r.count}건 (${Math.round((r.count / total) * 100)}%)">
        <span class="bd-name">${esc(r.name)}</span>
        <span class="bd-bar" aria-hidden="true">${r.cls === 'bd-rest' ? '' : `<span style="width:${(r.count / max) * 100}%${r.color ? `;background:${r.color}` : ''}"></span>`}</span>
        <span class="bd-num">${r.count}</span></li>`).join('');
    if (!zb.total) {
      $('breakdown').innerHTML = `<p class="empty">지난 24시간 동안 ${esc(zLabel)}에서는 규모 2.5 이상 지진이 없었어요.</p>`;
      return;
    }
    const TOP = 7;
    const rest = zb.regions.slice(TOP);
    const regionItems = zb.regions.slice(0, TOP).map((r) => ({ name: ko(r.name), orig: r.name, count: r.count })).concat(rest.length ? [{ name: `그 밖의 ${rest.length}개 지역`, count: rest.reduce((s, r) => s + r.count, 0), cls: 'bd-rest' }] : []);
    const rmax = Math.max(1, ...zb.regions.map((r) => r.count));
    const bmax = Math.max(1, ...zb.bands.map((b) => b.count));
    const check = S.zone === 'all'
      ? `지역별 합계 <b>${zb.total}건</b> = 대표값 <code>metadata.count</code> <b>${esc(zb.count)}건</b> ${zb.matches ? '<span class="chip fresh">일치</span>' : '<span class="chip error">불일치</span>'}`
      : `<b>${esc(zLabel)} ${zb.total}건</b> · 전체 ${vb.total}건 중 ${Math.round((zb.total / vb.total) * 100)}%`;
    $('breakdown').innerHTML = `
      <div class="bd-grid">
        <div class="card">
          <h4>지역별 <span class="muted small">${S.zone === 'all' ? '' : `${esc(zLabel)} · `}${zb.regions.length}개 지역 · 단위 건</span></h4>
          <ol class="bd-list">${rows(regionItems, rmax, zb.total)}</ol>
          <p class="muted small card-foot">지역은 USGS 위치 설명의 마지막 부분을 한글로 옮긴 거예요. 막대에 마우스를 올리면 원문이 보여요. 사전에 없는 지역은 원문 그대로 둬요.</p>
        </div>
        <div class="card">
          <h4>규모별 <span class="muted small">${S.zone === 'all' ? '' : `${esc(zLabel)} · `}단위 건</span></h4>
          <ol class="bd-list">${rows(zb.bands.map((b, i) => ({ name: `M ${b.label}`, count: b.count, color: Core.MAG_COLORS[i][1] })), bmax, zb.total)}</ol>
          <p class="bd-check">${check}</p>
        </div>
      </div>`;
  }

  function renderBanner(ds, v) {
    const st = v.status;
    const tag = v.synthetic ? `<span class="tag-synth">합성 fixture 재생: ${esc(v.synthetic)}</span>` : '';
    let html;
    if (v.loading) {
      html = `<div class="banner-box wait">${tag}<b>조회 중…</b> ${v.synthetic ? '합성 응답을 재생하고 있어요.' : '데이터 소스에 요청을 보냈어요.'}</div>`;
    } else if (st.errorCode !== 'none') {
      const def = Core.ERRORS[st.errorCode] || { title: st.errorCode, action: '' };
      const keep = st.lastGood
        ? `화면의 값은 <b>마지막 정상값</b>(조회 ${esc(fmtStamp(st.lastGood.fetchedAt))})이며 <b>오래된 값(stale)</b>이에요. 지우지 않고 유지합니다.`
        : '아직 받은 정상값이 없어서 보여줄 값이 없어요.';
      html = `<div class="banner-box error">${tag}
        <p class="banner-title"><b>실패 · ${esc(def.title)}</b> <code>error_code: ${esc(Core.contractCode(st.errorCode))}</code> <code>status: ${esc(st.freshness)}</code> <span class="muted small">세부 ${esc(st.errorCode)}</span></p>
        <p><b>무슨 일인가요?</b> ${esc(st.error.message)}</p>
        <p><b>다음 조치</b> ${esc(def.action)}</p>
        <p>${keep}</p>
        <button class="btn primary" type="button" data-action="retry">실제 소스로 다시 시도</button>
      </div>`;
    } else if (st.freshness === 'fresh') {
      html = `<div class="banner-box ok compact"><span class="dot" aria-hidden="true"></span><b>정상 수신</b><span>${esc(fmtStamp(st.lastGood.fetchedAt))} · ${esc(ds.provider || '데이터 소스')}</span><span class="banner-codes"><code>status: fresh</code> <code>error_code: none</code></span></div>`;
    } else {
      html = `<div class="banner-box wait"><b>아직 조회하지 않았어요.</b> ${st.lastGood ? '아래 값은 저장된 마지막 정상값이에요.' : ''} <button class="btn small" type="button" data-action="retry">지금 조회</button></div>`;
    }
    $('banner').innerHTML = html;
  }

  function renderHero(ds, v) {
    const st = v.status;
    const lg = st.lastGood;
    $('heroValue').textContent = lg ? fmtNum(lg.value, ds.decimals) : '–';
    $('heroUnit').textContent = lg ? lg.unit : '';
    $('heroTag').innerHTML = st.freshness === 'stale'
      ? '<span class="chip stale">오래된 값 (stale) · 마지막 정상값</span>'
      : st.freshness === 'fresh' ? '<span class="chip fresh">최신 (fresh)</span>' : '';
    document.querySelector('.hero').classList.toggle('is-stale', st.freshness === 'stale');
    // 전일 대비: 공개 기록이 2일 이상이면 공개 기록, 아니면 이 브라우저 기록의 마지막 두 날짜
    const pub = publicRows(ds.id);
    const rows = pub.length >= 2 ? pub : Store.localRecords(ds.id);
    const last = rows.length >= 2 ? Core.withChanges(rows, ds.decimals).pop() : null;
    $('heroDelta').innerHTML = last && last.change
      ? `<span class="delta ${last.change.delta > 0 ? 'up' : last.change.delta < 0 ? 'down' : ''}">전일 대비 ${esc(signed(last.change.delta, ds.decimals))}${esc(lg ? lg.unit : '')}</span> <span class="muted small">(${esc(last.change.from)} → ${esc(last.date)}${pub.length >= 2 ? '' : ' · 이 브라우저 기록'})</span>`
      : '<span class="muted small">전일 대비는 서로 다른 날짜 기록이 2건 쌓이면 보여요</span>';

    $('metaProvider').textContent = ds.provider || '';
    const url = lg ? lg.sourceUrl : ds.url;
    $('metaUrl').textContent = url;
    $('metaUrl').href = url;
    $('metaPlace').textContent = ds.place || '–';
    $('metaSourceTime').textContent = lg ? fmtStamp(lg.sourceTime) : '–';
    $('metaSourceRaw').textContent = lg ? `원본 값: ${lg.sourceTimeRaw}${({ unix: ' (유닉스 초)', 'unix-ms': ' (유닉스 밀리초)', auto: ' (UTC 등 시간대 포함)' })[ds.map.timeFormat] || ''}` : '';
    $('metaFetchedAt').innerHTML = lg
      ? `${esc(fmtStamp(lg.fetchedAt))}${v.origin === 'public' ? '<br><span class="muted small">공개 기록에서 불러온 값</span>' : ''}${st.checkedAt && st.errorCode !== 'none' ? `<br><span class="muted small">마지막 시도 ${esc(fmtStamp(st.checkedAt))} (실패)</span>` : ''}`
      : '–';
    const srcTz = lg && ds.map.timezone ? Core.getPath(lg.raw, ds.map.timezone) : null;
    $('metaTz').innerHTML = `${esc(Core.TIMEZONE_LABEL)}${srcTz ? `<br><span class="muted small">출처가 밝힌 시간대: ${esc(srcTz)}</span>` : ''}`;
    $('metaStatus').innerHTML = `${chip(st.freshness, v.loading)} <code>error_code: ${esc(Core.contractCode(st.errorCode))}</code>`;
    $('evSummary').textContent = lg
      ? `USGS · 출처 시각 ${fmtStamp(lg.sourceTime).slice(11)} · 조회 ${fmtStamp(lg.fetchedAt).slice(11)} · Asia/Seoul (UTC+9)`
      : '아직 받은 값이 없어요';
  }

  function rawCheck(ds, rec) {
    try {
      const n = Core.normalize(rec.raw, ds);
      return n.value === rec.value && n.unit === rec.unit && n.sourceTime === rec.sourceTime;
    } catch (e) { return false; }
  }

  function recordsTable(ds, rows, emptyText) {
    if (!rows.length) return `<p class="empty">${emptyText}</p>`;
    const d = ds.decimals;
    const withC = Core.withChanges(rows, d);
    const dates = new Set(rows.map((r) => r.date)).size;
    const body = [...withC].reverse().map((r) => `<tr>
      <td class="num">${esc(r.date)}</td>
      <td class="num strong">${esc(fmtNum(r.value, d))}</td>
      <td>${esc(r.unit)}</td>
      <td class="num">${esc(fmtStamp(r.sourceTime))}<br><span class="muted small code">${esc(r.sourceTime || '')}</span></td>
      <td class="num">${esc(fmtStamp(r.fetchedAt))}<br><span class="muted small code">${esc(r.fetchedAt || '')}</span></td>
      <td class="code wrap-cell small">${r.sourceUrl ? `<a href="${esc(r.sourceUrl)}" target="_blank" rel="noopener">${esc(r.sourceUrl)}</a>` : '—'}</td>
      <td class="num">${esc(r.runs || 1)}회</td>
      <td class="num">${r.change ? `<span class="delta ${r.change.delta > 0 ? 'up' : r.change.delta < 0 ? 'down' : ''}">${esc(signed(r.change.delta, d))}</span>${r.change.gapDays > 1 ? ` <span class="muted small">(${r.change.gapDays}일 간격)</span>` : ''}` : '<span class="muted">첫 기록</span>'}</td>
      <td>${rawCheck(ds, r) ? '<span class="chip fresh">원본 일치</span>' : '<span class="chip error">불일치</span>'}</td>
    </tr>`).join('');
    const recalc = withC.filter((r) => r.change).map((r) => {
      const again = Core.roundTo(r.value - r.change.fromValue, d);
      return `<li><span class="num">${esc(r.date)} ${esc(fmtNum(r.value, d))} − ${esc(r.change.from)} ${esc(fmtNum(r.change.fromValue, d))} = <b>${esc(signed(again, d))}</b></span> ${again === r.change.delta ? '<span class="chip fresh">화면값과 일치</span>' : '<span class="chip error">불일치</span>'}</li>`;
    }).join('');
    return `<p class="muted small">기록 ${rows.length}건 · 서로 다른 KST 날짜 ${dates}개</p>
      <div class="table-wrap"><table class="tbl">
        <thead><tr><th>날짜 (KST)</th><th>값</th><th>단위</th><th>출처 시각</th><th>조회 시각</th><th>출처 URL</th><th>실행</th><th>전일 대비</th><th>원본 대조</th></tr></thead>
        <tbody>${body}</tbody></table></div>
      ${recalc ? `<div class="recalc"><b>전일 대비 다시 계산</b> <span class="muted small">(조회 날짜 오름차순, 뒤 값 − 앞 값, 소수 ${d}자리)</span><ul>${recalc}</ul></div>` : ''}`;
  }

  function renderRecords(ds) {
    $('publicRecords').innerHTML = S.publicError
      ? `<p class="empty">공개 기록 파일을 읽지 못했어요: ${esc(S.publicError)}</p>`
      : recordsTable(ds, publicRows(ds.id), `아직 공개 기록이 없어요. 저장소의 Actions에서 "일별 기록 수집"을 <code>${esc(ds.id)}</code>로 실행하면 생겨요.`);
    $('localRecords').innerHTML = recordsTable(ds, Store.localRecords(ds.id), '아직 이 브라우저 기록이 없어요. "지금 조회"에 성공하면 오늘 날짜로 1건 저장돼요.');
  }

  function renderCompare(ds, v) {
    const lg = v.status.lastGood;
    if (!lg) { $('compare').innerHTML = '<p class="empty">아직 정상 응답이 없어요.</p>'; return; }
    let expected = null;
    try { expected = Core.normalize(lg.raw, ds); } catch (e) { /* 아래에서 불일치로 표시 */ }
    const shownValue = $('heroValue').textContent;
    const shownUnit = $('heroUnit').textContent;
    const shownTime = $('metaSourceTime').textContent;
    const shownUrl = $('metaUrl').textContent;
    const rawUnit = ds.map.unit ? Core.getPath(lg.raw, ds.map.unit) : `(응답에 없음 · 정의의 단위 글자 "${ds.unitText}")`;
    const ok = (b) => (b ? '<span class="chip fresh">일치</span>' : '<span class="chip error">불일치</span>');
    const rows = [
      ['값', `${ds.map.value} = ${JSON.stringify(Core.getPath(lg.raw, ds.map.value))}`, String(lg.value), shownValue,
        expected && expected.value === lg.value && Number(shownValue) === lg.value],
      ['단위', ds.map.unit ? `${ds.map.unit} = ${JSON.stringify(rawUnit)}` : rawUnit, lg.unit, shownUnit,
        expected && expected.unit === lg.unit && shownUnit === lg.unit],
      ['출처 시각', `${ds.map.time} = ${JSON.stringify(Core.getPath(lg.raw, ds.map.time))}`, lg.sourceTime, shownTime,
        expected && expected.sourceTime === lg.sourceTime && stampFromDisplay(shownTime) === lg.sourceTime],
      ['출처 URL', '(요청 주소)', lg.sourceUrl, shownUrl, lg.sourceUrl === ds.url && shownUrl === lg.sourceUrl],
    ];
    $('compare').innerHTML = `
      <p class="muted small">대상: 조회 ${esc(fmtStamp(lg.fetchedAt))}의 정상 응답 (${v.origin === 'public' ? '공개 기록' : '이 브라우저 저장값'})</p>
      <div class="table-wrap"><table class="tbl">
        <thead><tr><th>항목</th><th>원본 응답</th><th>저장값</th><th>화면 표시값</th><th>대조</th></tr></thead>
        <tbody>${rows.map((r) => `<tr><td>${esc(r[0])}</td><td class="code wrap-cell">${esc(r[1])}</td><td class="code wrap-cell">${esc(r[2])}</td><td class="code wrap-cell">${esc(r[3])}</td><td>${ok(r[4])}</td></tr>`).join('')}</tbody>
      </table></div>
      <details class="raw"><summary>원본 응답 전체 보기</summary><pre>${esc(JSON.stringify(lg.raw, null, 2))}</pre></details>`;
  }


  // ---------- T04 공개 fixture 재생 (합성 평가 상태 · 실제 기록/화면값과 분리) ----------
  const REPLAY_LABEL = {
    'T04-TIMEOUT': '느린 응답', 'T04-AUTH-401': '401 거절', 'T04-RATE-429': '호출 제한',
    'T04-OFFLINE': '오프라인', 'T04-SCHEMA-BREAK': '형식 변경',
  };
  function replayRun(ids, title) {
    try {
      S.replay = { ...Core.evalRun(S.t04, ids), title };
    } catch (e) {
      S.replay = { error: e.message };
    }
    renderReplay();
  }
  function replayRetry() {
    if (!S.replay || !S.replay.status) return;
    S.replay = { ...Core.evalApply(S.replay, S.t04[Core.T04_SEQ.retry]), title: `${S.replay.title} → 다시 시도` };
    renderReplay();
  }
  function renderReplay() {
    const ready = Core.T04_FILES.length === Object.keys(S.t04).length;
    $('replayActions').innerHTML = ready ? `
      <button type="button" class="btn small" data-replay="success">정상·일별 저장</button>
      ${Core.T04_SEQ.failures.map((id) => `<button type="button" class="btn small" data-replay="fail" data-id="${id}">실패: ${esc(REPLAY_LABEL[id])}</button>`).join('')}
      <button type="button" class="btn small" data-replay="recovery">오류 뒤 회복</button>
      <button type="button" class="btn small ghost" data-replay="reset">reset</button>`
      : '<p class="empty">공개 fixture 파일을 읽지 못했어요.</p>';
    const r = S.replay;
    if (!r || !r.status) {
      $('replayState').innerHTML = r && r.error ? `<p class="empty">${esc(r.error)}</p>` : '<p class="muted small">버튼을 누르면 reset 뒤 정해진 순서로 재생해요. 각 단계가 fixture의 expected와 맞는지 바로 대조합니다.</p>';
      return;
    }
    const st = r.status;
    const lg = r.lastGood;
    const stale = st.freshness === 'stale';
    const fmtDelta = (d) => (d == null ? '—' : `${d > 0 ? '+' : ''}${d}`);
    const allOk = r.steps.every((s) => s.pass);
    $('replayState').innerHTML = `
      <div class="replay-status ${stale ? 'is-stale' : 'is-fresh'}">
        <p class="banner-title"><b>${esc(r.title)}</b> <span class="chip ${stale ? 'stale' : 'fresh'}">${stale ? '오래된 값 (stale)' : '최신 (fresh)'}</span>
          <code>status: ${esc(st.freshness)}</code> <code>error_code: ${esc(st.error_code)}</code></p>
        <p>마지막 정상값 <b class="num">${lg ? esc(lg.value) : '—'}</b> ${lg ? esc(lg.unit) : ''} · 일별 행 <b>${r.rows.length}건</b> · 전일 대비 <b>${fmtDelta(r.delta)}</b>
          ${stale ? ' · 실패여도 정상값과 행은 지우지 않았어요.' : ''}</p>
        ${stale ? '<button type="button" class="btn primary" data-replay="retry">다시 시도 (T04-RECOVER-D2 재생)</button>' : ''}
      </div>
      <div class="table-wrap"><table class="tbl">
        <caption class="muted small">합성 일별 행 (signal_id + record_date 당 1건)</caption>
        <thead><tr><th>record_id</th><th>record_date</th><th>값</th><th>단위</th><th>마지막 조회</th><th>갱신 횟수</th></tr></thead>
        <tbody>${r.rows.map((x) => `<tr><td class="code">${esc(x.recordId)}</td><td>${esc(x.date)}</td><td class="num">${esc(x.value)}</td><td>${esc(x.unit)}</td><td class="code">${esc(x.fetchedAt)}</td><td>${esc(x.runs)}</td></tr>`).join('')}</tbody>
      </table></div>
      <div class="table-wrap"><table class="tbl">
        <caption class="muted small">재생 단계와 expected 대조 ${allOk ? '<span class="chip fresh">모두 일치</span>' : '<span class="chip error">불일치 있음</span>'}</caption>
        <thead><tr><th>#</th><th>fixture</th><th>status / error_code</th><th>행</th><th>저장값</th><th>변화</th><th>대조</th></tr></thead>
        <tbody>${r.steps.map((s, i) => `<tr><td>${i + 1}</td><td class="code">${esc(s.id)}</td><td class="code">${esc(s.status.freshness)} / ${esc(s.status.error_code)}${s.retryAfter ? ` <span class="muted small">retry-after ${esc(s.retryAfter)}s</span>` : ''}</td>
          <td>${s.rowCount}</td><td class="num">${s.storedValue ?? '—'}</td><td>${fmtDelta(s.delta)}</td>
          <td>${s.pass ? '<span class="chip fresh">일치</span>' : `<span class="chip error">불일치</span> <span class="small">${esc(s.checks.filter((c) => !c.ok).map((c) => `${c.k} ${c.actual}≠${c.expected}`).join(', '))}</span>`}</td></tr>`).join('')}</tbody>
      </table></div>`;
  }
  function renderFixtures() {
    $('fixtureButtons').innerHTML = S.fixtures.map((fx) => `
      <button type="button" class="fixture" data-fixture="${esc(fx.id)}">
        <span class="fixture-name">${esc(fx.label)}</span>
        <code>error_code: ${esc(Core.contractCode(fx.expect))}</code>
        <span class="muted small">${esc(fx.description)}</span>
      </button>`).join('') || '<p class="empty">fixture 파일을 읽지 못했어요.</p>';
  }

  function renderLog(ds) {
    const rows = Store.log(ds.id);
    $('log').innerHTML = rows.length ? `<div class="table-wrap"><table class="tbl">
      <thead><tr><th>시각</th><th>방식</th><th>결과</th><th>걸린 시간</th><th>내용</th></tr></thead>
      <tbody>${rows.map((r) => `<tr><td class="num">${esc(fmtStamp(r.at))}</td><td>${esc(r.mode)}</td>
        <td>${r.code === 'none' ? '<span class="chip fresh">성공</span>' : `<span class="chip error">${esc(Core.contractCode(r.code))}</span>`}</td>
        <td class="num">${esc(r.ms)}ms</td><td class="wrap-cell">${esc(r.text)}</td></tr>`).join('')}</tbody>
    </table></div>` : '<p class="empty">아직 조회 기록이 없어요.</p>';
  }

  function renderDefine(ds, v) {
    const lg = v.status.lastGood;
    const m = ds.map;
    const read = (p) => (lg && p ? JSON.stringify(Core.getPath(lg.raw, p)) : '–');
    const { origin, ...def } = ds; // eslint-disable-line no-unused-vars
    $('define').innerHTML = `
      <p class="muted small">어디서 어떤 필드를 읽는지 정한 설정이에요 (datasets.json). 응답 형식이 바뀌면 여기 경로를 고칩니다.</p>
      <div class="table-wrap"><table class="tbl">
        <thead><tr><th>항목</th><th>설정</th><th>마지막 정상 응답에서 읽은 값</th></tr></thead>
        <tbody>
          <tr><td>요청 주소</td><td class="code wrap-cell">${esc(ds.url)}</td><td>–</td></tr>
          <tr><td>값 경로</td><td class="code">${esc(m.value)}</td><td class="code">${esc(read(m.value))}</td></tr>
          <tr><td>출처 시각 경로</td><td class="code">${esc(m.time)} <span class="muted small">(${esc(m.timeFormat)})</span></td><td class="code">${esc(read(m.time))}</td></tr>
          <tr><td>단위</td><td class="code">${esc(m.unit || `글자: ${ds.unitText}`)}</td><td class="code">${esc(m.unit ? read(m.unit) : ds.unitText)}</td></tr>
          <tr><td>시간대 경로</td><td class="code">${esc(m.timezone || '–')}</td><td class="code">${esc(read(m.timezone))}</td></tr>
          <tr><td>소수 자릿수 · 조회 간격</td><td>${esc(ds.decimals ?? 2)}자리 · ${esc(ds.refreshMin || 30)}분</td><td>–</td></tr>
        </tbody></table></div>
      <details class="raw"><summary>정의 JSON</summary><pre>${esc(JSON.stringify(def, null, 2))}</pre></details>`;
  }

  function renderTabs() {
    document.querySelectorAll('.tab').forEach((t) => t.setAttribute('aria-selected', String(t.dataset.tab === S.tab)));
    document.querySelectorAll('.tab-panel').forEach((p) => { p.hidden = p.dataset.panel !== S.tab; });
  }

  function render() {
    const ds = getDs(S.selected);
    if (!ds) return;
    const v = viewOf(ds.id);
    $('dsCategory').textContent = ds.category || '';
    $('detail').dataset.accent = ds.accent || '';
    $('dsName').textContent = ds.name;
    $('dsProvider').textContent = ds.provider || '';
    $('fetchBtn').disabled = v.loading;
    $('recoverBtn').disabled = v.loading;
    renderBanner(ds, v);
    renderHero(ds, v);
    renderBreakdown(v);
    renderRecords(ds);
    renderCompare(ds, v);
    renderLog(ds);
    renderDefine(ds, v);
    renderTabs();
  }

  let toastTimer;
  function toast(msg) {
    $('toast').textContent = msg;
    $('toast').hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { $('toast').hidden = true; }, 2400);
  }

  // ---------- 이벤트 ----------
  function bind() {
    $('fetchBtn').addEventListener('click', () => check(S.selected));
    $('recoverBtn').addEventListener('click', () => check(S.selected));
    $('banner').addEventListener('click', (e) => {
      if (e.target.closest('[data-action="retry"]')) check(S.selected);
    });
    $('replayActions').addEventListener('click', (e) => {
      const b = e.target.closest('[data-replay]');
      if (!b) return;
      const k = b.dataset.replay;
      if (k === 'success') replayRun(Core.T04_SEQ.success, '정상·일별 저장');
      else if (k === 'fail') replayRun([...Core.T04_SEQ.baseline, b.dataset.id], `실패: ${REPLAY_LABEL[b.dataset.id]}`);
      else if (k === 'recovery') replayRun(Core.T04_SEQ.recovery, '오류 뒤 회복');
      else { S.replay = null; renderReplay(); }
    });
    $('replayState').addEventListener('click', (e) => {
      if (e.target.closest('[data-replay="retry"]')) replayRetry();
    });
    $('fixtureButtons').addEventListener('click', (e) => {
      const b = e.target.closest('[data-fixture]');
      if (!b) return;
      const fx = S.fixtures.find((f) => f.id === b.dataset.fixture);
      check(S.selected, fx);
      $('banner').scrollIntoView({ behavior: 'smooth', block: 'center' });
    });
    $('dayBar').addEventListener('click', (e) => {
      const b = e.target.closest('[data-day]');
      if (!b) return;
      S.day = b.dataset.day;
      renderBreakdown(viewOf(S.selected));
    });
    $('zoneBar').addEventListener('click', (e) => {
      const b = e.target.closest('[data-zone]');
      if (!b) return;
      S.zone = b.dataset.zone;
      renderBreakdown(viewOf(S.selected));
    });
    document.querySelectorAll('.tab').forEach((t) => t.addEventListener('click', () => { S.tab = t.dataset.tab; renderTabs(); }));
  }

  // ---------- 시작 ----------
  async function loadJson(path) {
    const res = await fetch(path, { cache: 'no-store' });
    if (!res.ok) throw new Error(`${path} HTTP ${res.status}`);
    return res.json();
  }

  async function start() {
    bind();
    try {
      S.registry = (await loadJson('datasets.json')).datasets || [];
    } catch (e) {
      S.registry = [];
      toast('등록부를 읽지 못했어요');
    }
    try {
      S.publicRecords = (await loadJson('data/records.json')).records || {};
    } catch (e) {
      S.publicError = e.message;
    }
    try {
      S.fixtures = (await loadJson('fixtures/failures.json')).fixtures || [];
    } catch (e) {
      S.fixtures = [];
    }
    try {
      const t04 = await Promise.all(Core.T04_FILES.map((f) => loadJson(`fixtures/t04/${f}.json`)));
      t04.forEach((j) => { S.t04[j.fixture_id] = j; });
    } catch (e) {
      S.t04 = {};
    }
    $('footer').innerHTML = `공개 데이터만 사용하며 개인정보나 비밀키를 저장하지 않습니다.<br>${allDatasets().map((d) => esc(d.attribution)).join(' · ')}`;
    renderFixtures();
    renderReplay();

    const list = allDatasets();
    if (!list.length) { $('dsName').textContent = '데이터셋이 없어요'; return; }
    S.selected = list[0].id;
    render();
    list.forEach((d) => check(d.id));

    // 데이터셋별 조회 간격이 지나면 다시 조회 (1분마다 확인)
    setInterval(() => {
      allDatasets().forEach((d) => {
        const v = viewOf(d.id);
        if (!v.loading && Date.now() - v.lastCheck >= (d.refreshMin || 30) * 60000) check(d.id);
      });
    }, 60000);
  }

  start();
})();
