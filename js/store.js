// ===== 이 브라우저 저장소 (localStorage) =====
// 저장하는 것: 직접 추가한 데이터셋, 데이터셋별 마지막 정상값·상태, 이 브라우저 일별 기록, 관측 로그
// 저장이 막힌 환경(시크릿 창 제한 등)에서도 앱은 메모리로 계속 동작합니다.
window.Store = (function () {
  const KEY = 'databoard:v1';
  let mem = { custom: [], status: {}, local: {}, log: {}, selected: null };

  try {
    const raw = localStorage.getItem(KEY);
    if (raw) mem = { ...mem, ...JSON.parse(raw) };
  } catch (e) { /* 읽기 불가: 빈 상태로 시작 */ }

  function persist() {
    try { localStorage.setItem(KEY, JSON.stringify(mem)); } catch (e) { /* 저장 불가 */ }
  }

  return {
    get custom() { return mem.custom; },
    saveCustom(ds) {
      mem.custom = [...mem.custom.filter((d) => d.id !== ds.id), ds];
      persist();
    },
    removeCustom(id) {
      mem.custom = mem.custom.filter((d) => d.id !== id);
      delete mem.status[id];
      delete mem.local[id];
      delete mem.log[id];
      persist();
    },

    status(id) { return mem.status[id] || null; },
    setStatus(id, st) { mem.status[id] = st; persist(); },

    localRecords(id) { return mem.local[id] || []; },
    setLocalRecords(id, rows) { mem.local[id] = rows; persist(); },

    log(id) { return mem.log[id] || []; },
    addLog(id, entry) {
      mem.log[id] = [entry, ...(mem.log[id] || [])].slice(0, 100);
      persist();
    },

    get selected() { return mem.selected; },
    set selected(id) { mem.selected = id; persist(); },
  };
})();
