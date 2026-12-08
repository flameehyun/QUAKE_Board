// 실제 공개 데이터 소스를 한 번 조회해서 data/records.json 에 일별 기록으로 저장합니다.
// 사용: node scripts/collect.js <데이터셋ID>      예) node scripts/collect.js usd-krw
//       node scripts/collect.js all
// 같은 Asia/Seoul 날짜에 다시 실행하면 그날 기록 1건만 갱신되고, 날짜가 바뀌면 새 기록이 추가됩니다.
// 조회에 실패하면 기존 기록은 건드리지 않고 종료 코드 1로 끝납니다.
const fs = require('fs');
const path = require('path');
const Core = require('../js/core.js');

const ROOT = path.join(__dirname, '..');
const target = process.argv[2];

(async () => {
  if (!target) {
    console.error('데이터셋 ID를 적어 주세요. 예) node scripts/collect.js usd-krw');
    process.exit(2);
  }
  const registry = JSON.parse(fs.readFileSync(path.join(ROOT, 'datasets.json'), 'utf8'));
  const file = path.join(ROOT, 'data', 'records.json');
  const store = JSON.parse(fs.readFileSync(file, 'utf8'));

  const list = target === 'all' ? registry.datasets : registry.datasets.filter((d) => d.id === target);
  if (!list.length) {
    console.error(`등록부에 '${target}' 데이터셋이 없어요.`);
    process.exit(2);
  }

  let failed = 0;
  for (const ds of list) {
    const before = (store.records[ds.id] || []).length;
    try {
      const result = await Core.fetchDataset(ds, (url, init) => fetch(url, init), { timeoutMs: 15000 });
      const rec = Core.toRecord(ds, result);
      store.records[ds.id] = Core.upsertDaily(store.records[ds.id] || [], rec);
      const after = store.records[ds.id].length;
      console.log(`[${ds.id}] ${rec.date} 값 ${rec.value} ${rec.unit} · 출처 시각 ${rec.sourceTime} · 행 수 ${before} → ${after}`);
    } catch (e) {
      failed++;
      console.error(`[${ds.id}] 실패 ${e.code || ''}: ${e.message} · 기존 기록 ${before}건 유지`);
    }
  }

  fs.writeFileSync(file, `${JSON.stringify(store, null, 2)}\n`);
  process.exit(failed ? 1 : 0);
})();
