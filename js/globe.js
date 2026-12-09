// ===== 지구본: 지난 24시간 지진 위치 (같은 USGS 응답의 좌표 사용) =====
// d3 · topojson · 세계 지도(land-110m)는 CDN에서 브라우저가 직접 받습니다. 키 없음.
// 지도를 못 받으면 격자만 있는 지구본, d3 자체를 못 받으면 안내 문구만 보여줍니다.
(function () {
  const svgEl = document.getElementById('globe');
  const noteEl = document.getElementById('globeNote');
  const note = (t) => { if (noteEl) noteEl.textContent = t; };
  window.Globe = { update() {}, setZone() {} };
  if (!svgEl) return;
  if (typeof d3 === 'undefined') { note('지도 라이브러리를 불러오지 못해 지구본을 표시하지 않아요. 나머지 화면은 그대로 동작해요.'); return; }

  const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const W = 420, H = 420, RECENT_MS = 3 * 3600e3;
  // 규모 구간별 색: 한 가지 갈색 계열을 연한 색 → 진한 색으로 (바다·땅 바탕과 모두 3:1 이상)
  const MAG_COLORS = [[4, '#a8743f'], [5, '#82502a'], [6, '#5c3119'], [Infinity, '#2e1a12']];
  const magColor = (m) => MAG_COLORS.find(([max]) => m < max)[1];
  const S = { quakes: [], land: null, rot: [150, -30], drag: false, hover: null, zone: 'all', target: null };
  const tip = document.createElement('div');
  tip.className = 'globe-tip';
  tip.hidden = true;
  svgEl.parentNode.appendChild(tip);
  const svg = d3.select(svgEl).attr('viewBox', `0 0 ${W} ${H}`);
  const proj = d3.geoOrthographic().scale(200).translate([W / 2, H / 2]).clipAngle(90);
  const path = d3.geoPath(proj);
  const sphere = svg.append('path').attr('class', 'g-sphere').datum({ type: 'Sphere' });
  const grat = svg.append('path').attr('class', 'g-grat').datum(d3.geoGraticule10());
  const land = svg.append('path').attr('class', 'g-land');
  const gq = svg.append('g');

  fetch('https://cdn.jsdelivr.net/npm/world-atlas@2/land-110m.json')
    .then((r) => r.json())
    .then((t) => { S.land = topojson.feature(t, t.objects.land); draw(); })
    .catch(() => note('해안선 지도를 불러오지 못해 격자만 표시해요.'));

  function draw() {
    proj.rotate(S.rot);
    sphere.attr('d', path);
    grat.attr('d', path);
    if (S.land) land.datum(S.land).attr('d', path);
    const center = [-S.rot[0], -S.rot[1]];
    const now = Date.now();
    gq.selectAll('g.q').each(function (d) {
      const g = d3.select(this);
      const vis = d3.geoDistance(d.coord, center) < Math.PI / 2 - 0.02;
      g.style('display', vis ? null : 'none');
      if (!vis) return;
      const [x, y] = proj(d.coord);
      g.attr('transform', `translate(${x.toFixed(1)},${y.toFixed(1)})`);
      if (d.recent && !reduce) {
        const p = ((now + d.phase) % 2000) / 2000; // 2초마다 퍼지는 물결
        g.select('.q-pulse').attr('r', d.r + p * 16).style('opacity', 1 - p);
      }
    });
  }

  // 천천히 회전 (끄는 동안·움직임 줄이기 설정이면 멈춤)
  if (!reduce) {
    let last = 0;
    d3.timer((t) => {
      const dt = t - last; last = t;
      if (S.target) { // 선택한 지역 묶음 쪽으로 부드럽게 돌기
        const dl = ((S.target[0] - S.rot[0] + 540) % 360) - 180, dp = S.target[1] - S.rot[1];
        S.rot[0] += dl * 0.08; S.rot[1] += dp * 0.08;
        if (Math.abs(dl) < 0.3 && Math.abs(dp) < 0.3) S.target = null;
      } else if (!S.drag && !S.hover && S.zone === 'all') S.rot[0] += dt * 0.006;
      draw();
    });
  }
  svg.call(d3.drag()
    .on('start', () => { hideTip(); S.drag = true; svgEl.classList.add('dragging'); })
    .on('drag', (e) => { S.rot[0] += e.dx * 0.4; S.rot[1] = Math.max(-80, Math.min(80, S.rot[1] - e.dy * 0.4)); draw(); })
    .on('end', () => { S.drag = false; svgEl.classList.remove('dragging'); }));

  // features → 점. 규모가 클수록 큰 점, 큰 점이 위에 오도록 작은 것부터 그림
  window.Globe.update = function (raw, stale, label) {
    const feats = raw && Array.isArray(raw.features) ? raw.features : [];
    const now = Date.now();
    S.quakes =feats.filter((f) => f.geometry && Array.isArray(f.geometry.coordinates)).map((f, i) => {
      const p = f.properties || {};
      const mag = typeof p.mag === 'number' ? p.mag : 2.5;
      return { id: f.id || i, coord: f.geometry.coordinates.slice(0, 2), mag, r: 2.2 + Math.max(0, mag - 2.5) * 2.2,
        recent: typeof p.time === 'number' && now - p.time < RECENT_MS, phase: (i * 397) % 2000, text: label(p), zone: window.Core ? Core.zoneOf(f.geometry.coordinates) : 'all' };
    }).sort((a, b) => a.mag - b.mag);
    svgEl.classList.toggle('is-stale', !!stale);
    svgEl.setAttribute('aria-label', `지난 24시간 지진 ${S.quakes.length}건의 위치를 표시한 지구본`);
    const sel = gq.selectAll('g.q').data(S.quakes, (d) => d.id);
    sel.exit().remove();
    const en = sel.enter().append('g').attr('class', 'q');
    en.append('circle').attr('class', 'q-pulse');
    en.append('circle').attr('class', 'q-dot');
    en.append('circle').attr('class', 'q-hit');
    en.on('mouseenter', (e, d) => showTip(d)).on('mouseleave', hideTip)
      .on('click', (e, d) => { e.stopPropagation(); S.hover === d ? hideTip() : showTip(d); });
    gq.selectAll('g.q').order()
      .classed('recent', (d) => d.recent)
      .each(function (d) {
        const g = d3.select(this);
        g.style('--q', magColor(d.mag));
        g.select('.q-dot').attr('r', d.r);
        g.select('.q-pulse').attr('r', d.r).style('opacity', d.recent ? 1 : 0);
        g.select('.q-hit').attr('r', d.r + 7);
      });
    if (S.hover && !S.quakes.includes(S.hover)) hideTip();
    draw();
  };

  // 점 설명 카드: 마우스를 올리거나 누르면 회전을 멈추고 점 옆에 표시
  const escT = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  function showTip(d) {
    S.hover = d;
    gq.selectAll('g.q').classed('active', (q) => q === d);
    tip.innerHTML = `<b>${escT(d.text.head)}</b><span>${escT(d.text.place)}</span><span class="t">${escT(d.text.time)}</span>`;
    tip.hidden = false;
    const [x, y] = proj(d.coord);
    const k = svgEl.clientWidth / W;
    const half = tip.offsetWidth / 2, wrapW = svgEl.clientWidth;
    tip.style.left = `${Math.max(half - 20, Math.min(wrapW - half + 20, x * k))}px`;
    tip.style.top = `${y * k}px`;
    tip.classList.toggle('below', y < H * 0.3);
  }
  function hideTip() {
    S.hover = null;
    tip.hidden = true;
    gq.selectAll('g.q').classed('active', false);
  }
  svg.on('click', hideTip);

  // 지역 묶음 선택: 그 지역으로 돌리고 나머지 점은 흐리게. 전체로 돌아오면 다시 천천히 회전
  window.Globe.setZone = function (zone, center) {
    S.zone = zone;
    gq.selectAll('g.q').classed('dim', (d) => zone !== 'all' && d.zone !== zone);
    if (S.hover && zone !== 'all' && S.hover.zone !== zone) hideTip();
    S.target = center ? [-center[0], -center[1]] : null;
    if (reduce && S.target) { S.rot = S.target.slice(); S.target = null; }
    draw();
  };
})();
