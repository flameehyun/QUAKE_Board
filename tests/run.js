// Node에서 테스트 실행: node tests/run.js  (GitHub Actions에서 수집 전에 실행)
const path = require('path');
const fs = require('fs');
const Core = require('../js/core.js');
const { run } = require('./tests.js');

(async () => {
  const fx = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'fixtures', 'failures.json'), 'utf8'));
  const t04 = {};
  for (const f of Core.T04_FILES) {
    const j = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'fixtures', 't04', `${f}.json`), 'utf8'));
    t04[j.fixture_id] = j;
  }
  const results = await run(Core, fx.fixtures, t04);
  for (const r of results) console.log(`${r.pass ? 'PASS' : 'FAIL'}  ${r.name}  — ${r.detail}`);
  const failed = results.filter((r) => !r.pass).length;
  console.log(`\n${results.length - failed}/${results.length} passed`);
  process.exit(failed ? 1 : 0);
})();
