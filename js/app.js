// ===== 화면: 정리(목록) · 저장(일별 기록) · 관측(상태·로그) · 관리(추가·수정·삭제) =====
(function () {
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  const S = {
    registry: [],        // datasets.json
    publicRecords: {},   // data/records.json → records
    publicError: null,
    fixtures: [],        // fixtures/failures.json
    view: {},            // 데이터셋별 화면 상태 { status, origin, loading, synthetic, lastCheck }
    selected: null,
    tab: 'records',
  };

  // ---------- 데이터셋 ----------
  function allDatasets() {
    const reg = S.registry.map((d) => ({ ...d, origin: 'registry' }));
    const local = Store.custom.filter((c) => !S.registry.some((r) => r.id === c.id)).map((d) => ({ ...d, origin: 'local' }));
    return [...reg, ...local];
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
  function renderList() {
    $('dsList').innerHTML = allDatasets().map((ds) => {
      const v = viewOf(ds.id);
      const lg = v.status.lastGood;
      return `<li><button type="button" class="ds-item${ds.id === S.selected ? ' active' : ''}" data-id="${esc(ds.id)}" aria-current="${ds.id === S.selected}">
        <span class="ds-item-top"><span class="ds-item-name">${esc(ds.name)}</span>${chip(v.status.freshness, v.loading)}</span>
        <span class="ds-item-val">${lg ? `${esc(fmtNum(lg.value, ds.decimals))} <small>${esc(lg.unit)}</small>` : '–'}</span>
        <span class="ds-item-meta">${esc(ds.category || '분류 없음')}${ds.origin === 'local' ? ' · 내 브라우저' : ''}${v.status.errorCode !== 'none' ? ` · ${esc(v.status.errorCode)}` : ''}</span>
      </button></li>`;
    }).join('');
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
        <p class="banner-title"><b>실패 · ${esc(def.title)}</b> <code>error_code: ${esc(st.errorCode)}</code> <code>status: ${esc(st.freshness)}</code></p>
        <p><b>무슨 일인가요?</b> ${esc(st.error.message)}</p>
        <p><b>다음 조치</b> ${esc(def.action)}</p>
        <p>${keep}</p>
        <button class="btn primary" type="button" data-action="retry">실제 소스로 다시 시도</button>
      </div>`;
    } else if (st.freshness === 'fresh') {
      html = `<div class="banner-box ok"><b>정상</b> <code>status: fresh</code> <code>error_code: none</code> ${esc(fmtStamp(st.lastGood.fetchedAt))}에 ${esc(ds.provider || '데이터 소스')}에서 받은 값이에요.</div>`;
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
    $('metaStatus').innerHTML = `${chip(st.freshness, v.loading)} <code>error_code: ${esc(st.errorCode)}</code>`;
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
      <td class="num">${esc(fmtStamp(r.sourceTime))}</td>
      <td class="num">${esc(fmtStamp(r.fetchedAt))}</td>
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
        <thead><tr><th>날짜 (KST)</th><th>값</th><th>단위</th><th>출처 시각</th><th>조회 시각</th><th>실행</th><th>전일 대비</th><th>원본 대조</th></tr></thead>
        <tbody>${body}</tbody></table></div>
      ${recalc ? `<div class="recalc"><b>전일 대비 다시 계산</b> <span class="muted small">(조회 날짜 오름차순, 뒤 값 − 앞 값, 소수 ${d}자리)</span><ul>${recalc}</ul></div>` : ''}`;
  }

  function renderRecords(ds) {
    $('publicRecords').innerHTML = S.publicError
      ? `<p class="empty">공개 기록 파일을 읽지 못했어요: ${esc(S.publicError)}</p>`
      : ds.origin === 'local'
        ? '<p class="empty">이 브라우저에서 추가한 데이터셋이라 공개 기록이 없어요. 공개 기록을 남기려면 datasets.json에 등록하세요.</p>'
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

  function renderFixtures() {
    $('fixtureButtons').innerHTML = S.fixtures.map((fx) => `
      <button type="button" class="fixture" data-fixture="${esc(fx.id)}">
        <span class="fixture-name">${esc(fx.label)}</span>
        <code>${esc(fx.expect)}</code>
        <span class="muted small">${esc(fx.description)}</span>
      </button>`).join('') || '<p class="empty">fixture 파일을 읽지 못했어요.</p>';
  }

  function renderLog(ds) {
    const rows = Store.log(ds.id);
    $('log').innerHTML = rows.length ? `<div class="table-wrap"><table class="tbl">
      <thead><tr><th>시각</th><th>방식</th><th>결과</th><th>걸린 시간</th><th>내용</th></tr></thead>
      <tbody>${rows.map((r) => `<tr><td class="num">${esc(fmtStamp(r.at))}</td><td>${esc(r.mode)}</td>
        <td>${r.code === 'none' ? '<span class="chip fresh">성공</span>' : `<span class="chip error">${esc(r.code)}</span>`}</td>
        <td class="num">${esc(r.ms)}ms</td><td class="wrap-cell">${esc(r.text)}</td></tr>`).join('')}</tbody>
    </table></div>` : '<p class="empty">아직 조회 기록이 없어요.</p>';
  }

  function renderDefine(ds, v) {
    const lg = v.status.lastGood;
    const m = ds.map;
    const read = (p) => (lg && p ? JSON.stringify(Core.getPath(lg.raw, p)) : '–');
    const { origin, ...def } = ds;
    $('define').innerHTML = `
      <p class="muted small">${origin === 'registry' ? '공개 등록부(datasets.json)의 데이터셋이에요. 수정하려면 "정의 수정"으로 복제한 뒤 바꾸세요.' : '이 브라우저에서 추가한 데이터셋이에요.'}</p>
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
    renderList();
    const ds = getDs(S.selected);
    if (!ds) return;
    const v = viewOf(ds.id);
    $('dsCategory').textContent = `${ds.category || '분류 없음'}${ds.origin === 'local' ? ' · 이 브라우저에서 추가' : ' · 공개 등록부'}`;
    $('dsName').textContent = ds.name;
    $('dsProvider').textContent = ds.provider || '';
    $('fetchBtn').disabled = v.loading;
    $('recoverBtn').disabled = v.loading;
    $('editBtn').textContent = ds.origin === 'local' ? '정의 수정' : '복제해서 수정';
    renderBanner(ds, v);
    renderHero(ds, v);
    renderRecords(ds);
    renderCompare(ds, v);
    renderLog(ds);
    renderDefine(ds, v);
    renderTabs();
  }

  function select(id) {
    S.selected = id;
    Store.selected = id;
    render();
  }

  // ---------- 관리: 데이터셋 편집기 ----------
  let editing = null; // { mode: 'new'|'edit'|'copy', id }

  function fillEditor(ds) {
    const m = (ds && ds.map) || {};
    $('f-id').value = ds ? ds.id : '';
    $('f-name').value = ds ? ds.name : '';
    $('f-category').value = (ds && ds.category) || '';
    $('f-provider').value = (ds && ds.provider) || '';
    $('f-url').value = (ds && ds.url) || '';
    $('f-place').value = (ds && ds.place) || '';
    $('f-value').value = m.value || '';
    $('f-time').value = m.time || '';
    $('f-timeFormat').value = m.timeFormat || 'local-kst';
    $('f-unit').value = m.unit || '';
    $('f-unitText').value = (ds && ds.unitText) || '';
    $('f-tz').value = m.timezone || '';
    $('f-decimals').value = ds && ds.decimals !== undefined ? ds.decimals : 2;
    $('f-refresh').value = (ds && ds.refreshMin) || 30;
  }

  function readDraft() {
    const t = (id) => $(id).value.trim();
    const draft = {
      id: t('f-id'), name: t('f-name'), category: t('f-category'), provider: t('f-provider'),
      place: t('f-place'), url: t('f-url'),
      map: { value: t('f-value'), time: t('f-time'), timeFormat: $('f-timeFormat').value, unit: t('f-unit') || null, timezone: t('f-tz') || null },
      decimals: Number($('f-decimals').value || 2),
      refreshMin: Math.max(5, Number($('f-refresh').value || 30)),
    };
    if (t('f-unitText')) draft.unitText = t('f-unitText');
    return draft;
  }

  function draftProblems(draft) {
    const p = Core.validateDataset(draft);
    if (S.registry.some((r) => r.id === draft.id)) p.push('공개 등록부에 같은 ID가 있어요. 다른 ID를 쓰세요');
    if (editing.mode !== 'edit' && Store.custom.some((c) => c.id === draft.id)) p.push('이 브라우저에 같은 ID가 이미 있어요');
    return p;
  }

  function openEditor(mode, ds) {
    editing = { mode, id: ds ? ds.id : null };
    $('editor-title').textContent = mode === 'new' ? '데이터셋 추가' : mode === 'edit' ? '데이터셋 수정' : '등록부 데이터셋 복제';
    fillEditor(mode === 'copy' ? { ...ds, id: `${ds.id}-copy`, name: `${ds.name} (복제)` } : ds);
    $('f-id').readOnly = mode === 'edit';
    $('deleteDs').hidden = mode !== 'edit';
    $('deleteDs').textContent = '이 데이터셋 삭제';
    $('deleteDs').dataset.armed = '';
    $('editorProblems').textContent = '';
    $('editorPreview').innerHTML = '';
    $('editor').showModal();
  }

  async function testDraft() {
    const draft = readDraft();
    const problems = Core.validateDataset(draft);
    $('editorProblems').textContent = problems.join(' · ');
    if (problems.length) return;
    $('editorPreview').innerHTML = '<p class="muted">조회 중…</p>';
    try {
      const r = await Core.fetchDataset(draft, (url, init) => fetch(url, init));
      $('editorPreview').innerHTML = `<p><span class="chip fresh">성공</span> 값 <b>${esc(r.normalized.value)}</b> ${esc(r.normalized.unit)} · 출처 시각 ${esc(fmtStamp(r.normalized.sourceTime))} · ${esc(r.ms)}ms</p>
        <details class="raw" open><summary>원본 응답</summary><pre>${esc(JSON.stringify(r.raw, null, 2).slice(0, 4000))}</pre></details>`;
    } catch (e) {
      $('editorPreview').innerHTML = `<p><span class="chip error">${esc(e.code || 'ERROR')}</span> ${esc(e.message)}</p>${e.code === 'NETWORK_ERROR' ? '<p class="muted small">브라우저에서 부를 수 없는 주소(CORS 미허용)일 수도 있어요.</p>' : ''}`;
    }
  }

  async function copyText(text, fallbackEl) {
    try {
      await navigator.clipboard.writeText(text);
      toast('복사했어요');
    } catch (e) {
      fallbackEl.innerHTML = `<textarea class="copy-area" rows="10" readonly>${esc(text)}</textarea>`;
      fallbackEl.querySelector('textarea').select();
      toast('자동 복사가 막혀 있어요. 선택된 글자를 직접 복사하세요');
    }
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
    $('dsList').addEventListener('click', (e) => {
      const b = e.target.closest('[data-id]');
      if (b) select(b.dataset.id);
    });
    $('fetchBtn').addEventListener('click', () => check(S.selected));
    $('recoverBtn').addEventListener('click', () => check(S.selected));
    $('banner').addEventListener('click', (e) => {
      if (e.target.closest('[data-action="retry"]')) check(S.selected);
    });
    $('fixtureButtons').addEventListener('click', (e) => {
      const b = e.target.closest('[data-fixture]');
      if (!b) return;
      const fx = S.fixtures.find((f) => f.id === b.dataset.fixture);
      check(S.selected, fx);
      $('banner').scrollIntoView({ behavior: 'smooth', block: 'center' });
    });
    document.querySelectorAll('.tab').forEach((t) => t.addEventListener('click', () => { S.tab = t.dataset.tab; renderTabs(); }));

    $('addBtn').addEventListener('click', () => openEditor('new', null));
    $('editBtn').addEventListener('click', () => {
      const ds = getDs(S.selected);
      openEditor(ds.origin === 'local' ? 'edit' : 'copy', ds);
    });
    $('cancelEdit').addEventListener('click', () => $('editor').close());
    $('testDraft').addEventListener('click', testDraft);
    $('copyDraft').addEventListener('click', () => {
      const d = readDraft();
      copyText(JSON.stringify(d, null, 2), $('editorPreview'));
    });
    $('saveDraft').addEventListener('click', () => {
      const draft = readDraft();
      const problems = draftProblems(draft);
      $('editorProblems').textContent = problems.join(' · ');
      if (problems.length) return;
      Store.saveCustom(draft);
      delete S.view[draft.id];
      $('editor').close();
      select(draft.id);
      toast('데이터셋을 저장했어요');
      check(draft.id);
    });
    $('deleteDs').addEventListener('click', () => {
      const btn = $('deleteDs');
      if (!btn.dataset.armed) {
        btn.dataset.armed = '1';
        btn.textContent = '한 번 더 누르면 기록까지 삭제돼요';
        return;
      }
      Store.removeCustom(editing.id);
      delete S.view[editing.id];
      $('editor').close();
      select(allDatasets()[0].id);
      toast('데이터셋을 삭제했어요');
    });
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
    $('footer').innerHTML = `공개 데이터만 사용하며 개인정보나 비밀키를 저장하지 않습니다.<br>${S.registry.map((d) => esc(d.attribution)).join(' · ')}`;
    renderFixtures();

    const list = allDatasets();
    if (!list.length) { $('dsName').textContent = '데이터셋이 없어요'; return; }
    S.selected = list.some((d) => d.id === Store.selected) ? Store.selected : list[0].id;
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
