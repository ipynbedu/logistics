// ─────────────────────────────────────────────────────────────────────────────
// 옵션 편집판: LLM 없이 옵션만으로 클릭센스 차트를 바꿔 본다.
//  · 차트마다 미리보기 재현용 집계 표(INLINE)를 브라우저에서 다시 집계해 미리보기 모델을 만들고 QlikChart로 그린다
//  · 같은 옵션을 클릭센스 시각화 JSON(원본용·미리보기용)과 차트 표현식에 그대로 반영해 보여 준다
// 지원 측정값 식(이 페이지가 만든 형태): Sum([a]) · Sum([a]) / Sum([b]) · Sum([건수]) / Sum(TOTAL <[d]> [건수])
// ─────────────────────────────────────────────────────────────────────────────
(() => {
  const data = JSON.parse(document.getElementById('models').textContent);
  const SW = ['#3182F6', '#03B26C', '#FF9500', '#F04452', '#8B5CF6', '#00B8D9', '#4E5968'];
  const TYPE_KO = { barchart: '막대', linechart: '선', combochart: '콤보', piechart: '파이', table: '표', scatterplot: '산점도' };
  const FMTS = [['', '원래'], ['#,##0', '1,234'], ['#,##0.0', '1,234.5'], ['#,##0.00', '1,234.56'], ['0.0%', '12.3%'], ['0.000', '0.123']];
  const esc = t => String(t ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const num = v => { const n = parseFloat(v); return Number.isFinite(n) ? n : null; };
  const clone = o => JSON.parse(JSON.stringify(o));

  // ── 측정값 식 해석 ─────────────────────────────────────────────────────
  function parseMeasure(expr) {
    let m = expr.match(/^Sum\(\[(.+?)\]\)\s*\/\s*Sum\(TOTAL\s*<\[(.+?)\]>\s*\[(.+?)\]\)$/);
    if (m) return { kind: 'share', field: m[1], by: m[2] };
    m = expr.match(/^Sum\(\[(.+?)\]\)\s*\/\s*Sum\(\[(.+?)\]\)$/);
    if (m) return { kind: 'ratio', num: m[1], den: m[2] };
    m = expr.match(/^Sum\(\[(.+?)\]\)$/);
    if (m) return { kind: 'sum', field: m[1] };
    return { kind: 'unknown' };
  }
  // 집계 바꾸기: 평균(비율) → 합계 · 건수, 구성비 → 건수
  function aggOptions(p) {
    if (p.kind === 'ratio') return [['', '평균'], ['sum', '합계'], ['count', '건수']];
    if (p.kind === 'share') return [['', '구성비(%)'], ['count', '건수']];
    return null;
  }
  function measureVariant(m, p, agg) {
    const base = { ...m };
    if (!agg) return base;
    const realField = (m.real.match(/\[([^\]]+)\]\)?\s*$/) || [])[1] || '';
    if (p.kind === 'ratio' && agg === 'sum') return { ...base, label: base.label.replace(/^평균 /, '합계 ').replace(/ 비율$/, ' 합계'), preview: `Sum([${p.num}])`, real: m.real.replace(/^Avg\(/, 'Sum('), fmt: '#,##0' };
    if (p.kind === 'ratio' && agg === 'count') return { ...base, label: '건수', preview: `Sum([${p.den}])`, real: m.real.replace(/^Avg\(/, 'Count('), fmt: '#,##0' };
    if (p.kind === 'share' && agg === 'count') return { ...base, label: '건수', preview: `Sum([${p.field}])`, real: m.real.replace(/\s*\/\s*Count\(TOTAL.*$/, ''), fmt: '#,##0' };
    return base;
  }

  // ── 집계 표로 미리보기 모델 만들기 ─────────────────────────────────────
  function buildModel(c, st) {
    const header = c.header, rows = c.rows;
    const col = name => header.indexOf(name);
    const measures = c.measures.map((m, i) => measureVariant(m, parseMeasure(m.preview), i === 0 ? st.agg : ''));
    const parsed = measures.map(m => parseMeasure(m.preview));
    const dims = c.dims.map(d => col(d.name));
    const fmtOf = m => st.fmt || m.fmt;
    const type = st.type;
    const base = {
      type, title: st.title, subtitle: st.subtitle, notes: [], referenceLines: [], tableHeaders: [], tableRows: [], tableDimensionCount: 0, points: [], boxes: [],
      showLabels: st.labels, showMarkers: true, showLegend: st.legend, colorMode: st.color === 'primary' ? 'primary' : st.color, primaryColor: st.swatch,
      horizontal: st.orientation === 'horizontal', stacked: st.grouping === 'stacked', donut: st.donut, dimensionLabel: c.dims[0]?.label || '',
      axisMin: num(st.min), axisMax: num(st.max), categories: [], series: []
    };
    if (c.kind === 'scatter' && type === 'scatterplot') {
      const xi = col(parsed[0].field), yi = col(parsed[1].field);
      const orig = c.model?.points || [];
      base.points = rows.map((r, i) => ({ label: String(r[dims[0]]), x: num(r[xi]), y: num(r[yi]), size: null,
        color: st.color === 'primary' ? st.swatch : st.color === 'byExpression' ? (orig[i]?.color || null) : null })).filter(p => p.x !== null && p.y !== null);
      if (st.color === 'byExpression') base.colorMode = 'byExpression';
      base.xLabel = measures[0].label; base.yLabel = measures[1].label;
      base.series = measures.map(m => ({ name: m.label, values: [], kind: 'bar', axis: 0, format: fmtOf(m) }));
      addRef(base, st, base.points.map(p => p.y));
      return { model: base, measures };
    }
    // 그룹 집계
    const evalGroup = (p, rs, all) => {
      const S = f => rs.reduce((a, r) => a + (num(r[col(f)]) || 0), 0);
      if (p.kind === 'sum') return rs.some(r => num(r[col(p.field)]) !== null) ? S(p.field) : null;
      if (p.kind === 'ratio') { const d = S(p.den); return d ? S(p.num) / d : null; }
      if (p.kind === 'share') { const k = rs[0]?.[dims[0]]; const tot = all.filter(r => r[dims[0]] === k).reduce((a, r) => a + (num(r[col(p.field)]) || 0), 0); return tot ? S(p.field) / tot : null; }
      return null;
    };
    const keys0 = [...new Set(rows.map(r => r[dims[0]]))];
    let cats = keys0.map((k, order) => ({ k, order, rows: rows.filter(r => r[dims[0]] === k) }));
    cats.forEach(g => { g.v = evalGroup(parsed[0], g.rows, rows); });
    // 상위 N (첫 측정값 기준)
    if (st.topN) cats = [...cats].sort((a, b) => (b.v ?? -Infinity) - (a.v ?? -Infinity)).slice(0, st.topN);
    const sorters = {
      desc: (a, b) => (b.v ?? -Infinity) - (a.v ?? -Infinity), asc: (a, b) => (a.v ?? Infinity) - (b.v ?? Infinity),
      dim: (a, b) => { const x = num(a.k), y = num(b.k); return x !== null && y !== null ? x - y : String(a.k).localeCompare(String(b.k), 'ko'); },
      load: (a, b) => a.order - b.order
    };
    cats.sort(sorters[st.sort] || sorters.load);
    base.categories = cats.map(g => String(g.k));
    if (dims.length === 2 && parsed[0].kind !== 'unknown') {
      const keys1 = [...new Set(rows.map(r => r[dims[1]]))];
      base.seriesAreDimension = true;
      base.series = keys1.map(k1 => ({ name: String(k1), kind: type === 'linechart' ? 'line' : 'bar', axis: 0, format: fmtOf(measures[0]),
        values: cats.map(g => { const rs = g.rows.filter(r => r[dims[1]] === k1); return rs.length ? evalGroup(parsed[0], rs, rows) : null; }) }));
    } else {
      base.series = measures.map((m, i) => ({
        name: m.label, format: fmtOf(m), values: cats.map(g => evalGroup(parsed[i], g.rows, rows)),
        kind: type === 'combochart' ? (m.series?.type || (i === 0 ? 'bar' : 'line')) : type === 'linechart' ? 'line' : 'bar',
        axis: type === 'combochart' ? (m.series?.axis ?? (i === 0 ? 0 : 1)) : 0
      }));
    }
    if (type === 'table') {
      base.tableHeaders = [...c.dims.map(d => d.label), ...base.series.map(s => s.name)];
      base.tableDimensionCount = 1;
      base.tableRows = base.categories.map((k, i) => [k, ...base.series.map(s => s.values[i] === null ? '' : window.QlikChart.format(s.values[i], s.format))]);
    }
    addRef(base, st, base.series[0]?.values || []);
    return { model: base, measures };
  }
  function addRef(model, st, values) {
    const vs = values.filter(v => v !== null && v !== undefined);
    if (st.ref === 'avg' && vs.length) model.referenceLines.push({ value: vs.reduce((a, b) => a + b, 0) / vs.length, label: st.refLabel || '평균' });
    if (st.ref === 'value' && num(st.refValue) !== null) model.referenceLines.push({ value: num(st.refValue), label: st.refLabel || '목표' });
  }

  // ── 시각화 JSON에 옵션 반영 (클릭센스 개체 속성) ─────────────────────────
  function applyJson(base, c, st, measures, real) {
    const j = clone(base);
    j.visualization = st.type; j.qInfo = { ...(j.qInfo || {}), qType: st.type };
    j.title = st.title; j.subtitle = st.subtitle;
    const cube = j.qHyperCubeDef;
    cube.qMeasures.forEach((node, i) => {
      const m = measures[i];
      node.qDef.qDef = real ? m.real : m.preview; node.qDef.qLabel = m.label;
      node.qDef.qNumFormat = { ...(node.qDef.qNumFormat || {}), qType: 'F', qFmt: st.fmt || m.fmt };
      if (st.type === 'combochart') node.qDef.series = m.series || { type: i === 0 ? 'bar' : 'line', axis: i === 0 ? 0 : 1 }; else delete node.qDef.series;
      delete node.qSortBy;
    });
    const d0 = cube.qDimensions[0];
    delete cube.qInterColumnSortOrder;
    if (st.sort === 'desc' || st.sort === 'asc') {
      cube.qMeasures[0].qSortBy = { qSortByNumeric: st.sort === 'desc' ? -1 : 1 };
      cube.qInterColumnSortOrder = [cube.qDimensions.length, ...cube.qDimensions.map((_, i) => i)];
    } else if (d0) d0.qDef.qSortCriterias = [st.sort === 'dim' ? { qSortByNumeric: 1, qSortByAscii: 1 } : { qSortByLoadOrder: 1 }];
    if (d0) {
      if (st.topN) d0.qOtherTotalSpec = { qOtherMode: 'OTHER_COUNTED', qOtherCounted: { qv: String(st.topN) }, qSuppressOther: true, qOtherSortMode: 'OTHER_SORT_DESCENDING' };
      else delete d0.qOtherTotalSpec;
    }
    ['orientation', 'barGrouping', 'dataPoint', 'donut', 'measureAxis', 'refLine'].forEach(k => delete j[k]);
    if (st.type === 'barchart') { j.orientation = st.orientation; j.barGrouping = { grouping: st.grouping }; }
    if (['barchart', 'linechart', 'combochart', 'piechart'].includes(st.type)) j.dataPoint = { showLabels: st.labels, ...(st.type === 'linechart' ? { show: true } : {}) };
    if (st.type === 'piechart') j.donut = { showAsDonut: st.donut };
    j.legend = { show: st.legend };
    j.color = st.color === 'byExpression' ? { auto: false, mode: 'byExpression', expressionIsColor: true } : st.color === 'auto' ? { auto: true } : st.color === 'primary' ? { auto: false, mode: 'primary', paletteColor: { color: st.swatch } }
      : st.color === 'byDimension' ? { auto: false, mode: 'byDimension', byDimDef: { type: 'index', key: '0', label: c.dims[0]?.label } }
      : { auto: false, mode: 'byMeasure', measureScheme: 'sg', byMeasureDef: { type: 'expression', key: cube.qMeasures[0].qDef.qDef, label: measures[0].label } };
    if (num(st.min) !== null || num(st.max) !== null)
      j.measureAxis = { autoMinMax: false, minMax: num(st.min) !== null && num(st.max) !== null ? 'minMax' : num(st.min) !== null ? 'min' : 'max', min: num(st.min) ?? 0, max: num(st.max) ?? 0 };
    if (st.ref !== 'none') {
      const dimRef = real ? (c.realDim || `[${c.dims[0]?.name}]`) : `[${c.dims[0]?.name}]`;
      const expr = st.ref === 'avg' ? `=Avg(TOTAL Aggr(${cube.qMeasures[0].qDef.qDef}, ${dimRef}))` : String(num(st.refValue) ?? 0);
      j.refLine = { refLines: [{ show: true, label: st.refLabel || (st.ref === 'avg' ? '평균' : '목표'), refLineExpr: { value: expr }, paletteColor: { color: '#F04452' }, style: { lineType: 'dashed' } }] };
    }
    return j;
  }

  function expressions(c, st, measures) {
    const out = [];
    c.dims.forEach((d, i) => out.push(`// 차원 ${i + 1}: ${d.label}`, i === 0 && c.realDim ? c.realDim : `[${d.name}]`));
    measures.forEach((m, i) => out.push(`// 측정값 ${i + 1}: ${m.label}  (원본 행 데이터 기준)`, m.real));
    out.push('', '// ── 미리보기용 집계 표(INLINE)에서 같은 값을 내는 식 ──');
    measures.forEach(m => out.push(`// ${m.label}`, m.preview));
    const notes = [];
    if (st.topN) notes.push(`// 상위 ${st.topN}개만: 차원 '제한' = 상위 ${st.topN} (qOtherTotalSpec · OTHER_COUNTED)`);
    if (st.sort !== c.base.sort) notes.push(`// 정렬: ${{ desc: '측정값 내림차순', asc: '측정값 오름차순', dim: '차원 값 순서', load: '로드 순서' }[st.sort]}`);
    if (st.ref === 'avg') notes.push(`// 참조선(평균): =Avg(TOTAL Aggr(${measures[0].real}, ${c.realDim || `[${c.dims[0]?.name}]`}))`);
    if (st.ref === 'value') notes.push(`// 참조선(목표값): ${num(st.refValue) ?? 0}`);
    if (st.fmt) notes.push(`// 숫자 형식: Num(…, '${st.fmt}')  ·  예) Num(${measures[0].real}, '${st.fmt}')`);
    if (notes.length) out.push('', '// ── 옵션으로 바뀐 부분 ──', ...notes);
    return out.join('\n');
  }

  // ── 옵션 패널 ──────────────────────────────────────────────────────────
  function initial(c) {
    const j = c.rjson;
    const sort = c.sort === 'measure_desc' ? 'desc' : c.sort === 'dim_num' || c.sort === 'dim_text' ? 'dim' : 'load';
    return {
      type: j.visualization, title: j.title || '', subtitle: j.subtitle || '', orientation: j.orientation || 'vertical', grouping: j.barGrouping?.grouping || 'grouped',
      labels: !!j.dataPoint?.showLabels, legend: j.legend?.show !== false, color: ['byDimension', 'byMeasure', 'byExpression', 'primary'].includes(j.color?.mode) ? j.color.mode : 'auto', swatch: SW[0], donut: !!j.donut?.showAsDonut,
      sort, topN: 0, agg: '', fmt: '', ref: 'none', refValue: '', refLabel: '', min: '', max: ''
    };
  }
  function typesFor(c) {
    if (c.kind === 'scatter') return c.dims.length === 1 && c.header.length === 3 ? ['scatterplot', 'linechart', 'table'] : ['scatterplot'];
    const t = ['barchart', 'linechart'];
    if (c.measures.length >= 2) t.push('combochart');
    const positive = (c.model?.series?.[0]?.values || []).every(v => v === null || v >= 0);
    if (c.measures.length === 1 && c.dims.length === 1 && positive) t.push('piechart');
    if (c.dims.length === 1) t.push('table');
    return t;
  }
  const seg = (key, opts, cur) => `<div class="seg" data-key="${key}">${opts.map(([v, l]) => `<button type="button" data-v="${esc(v)}" class="${String(cur) === String(v) ? 'on' : ''}">${esc(l)}</button>`).join('')}</div>`;
  function panelHtml(c, st) {
    const t = typesFor(c);
    const agg = aggOptions(parseMeasure(c.measures[0].preview));
    const cat = st.type !== 'scatterplot';
    const rows = [];
    rows.push(['차트 종류', seg('type', t.map(v => [v, TYPE_KO[v]]), st.type)]);
    if (st.type === 'barchart') rows.push(['방향', seg('orientation', [['vertical', '세로'], ['horizontal', '가로']], st.orientation)]);
    if (st.type === 'barchart' && (c.dims.length === 2 || c.measures.length >= 2)) rows.push(['막대 배치', seg('grouping', [['grouped', '그룹'], ['stacked', '누적']], st.grouping)]);
    if (st.type === 'piechart') rows.push(['모양', seg('donut', [['false', '파이'], ['true', '도넛']], String(st.donut))]);
    if (agg && cat) rows.push(['집계', seg('agg', agg, st.agg)]);
    if (cat && c.kind !== 'scatter') {
      rows.push(['정렬', seg('sort', [['desc', '값 ↓'], ['asc', '값 ↑'], ['dim', '차원'], ['load', '로드 순서']], st.sort)]);
      rows.push(['상위 N', seg('topN', [[0, '전체'], [5, '5'], [10, '10'], [15, '15']], st.topN)]);
    }
    if (st.type !== 'table') {
      rows.push(['값 레이블', seg('labels', [['true', '켜기'], ['false', '끄기']], String(st.labels))]);
      rows.push(['범례', seg('legend', [['true', '켜기'], ['false', '끄기']], String(st.legend))]);
      const colorOpts = st.type === 'scatterplot' ? [['byExpression', '값 구간'], ['auto', '자동'], ['primary', '단색']] : [['byDimension', '차원별'], ['byMeasure', '값 그라데이션'], ['auto', '자동'], ['primary', '단색']];
      rows.push(['색', seg('color', colorOpts, st.color) +
        (st.color === 'primary' ? `<div class="sw">${SW.map(s => `<button type="button" data-swatch="${s}" class="${s === st.swatch ? 'on' : ''}" style="background:${s}" title="${s}"></button>`).join('')}</div>` : '')]);
    }
    if (st.type !== 'table' && st.type !== 'piechart') {
      rows.push(['참조선', seg('ref', [['none', '없음'], ['avg', '평균'], ['value', '목표값']], st.ref) +
        (st.ref === 'value' ? `<input data-key="refValue" type="number" step="any" placeholder="값" value="${esc(st.refValue)}">` : '') +
        (st.ref !== 'none' ? `<input data-key="refLabel" placeholder="이름" value="${esc(st.refLabel)}">` : '')]);
      rows.push(['축 범위', `<input data-key="min" type="number" step="any" placeholder="최솟값 자동" value="${esc(st.min)}"><input data-key="max" type="number" step="any" placeholder="최댓값 자동" value="${esc(st.max)}">`]);
    }
    rows.push(['숫자 형식', `<select data-key="fmt">${FMTS.map(([v, l]) => `<option value="${esc(v)}" ${v === st.fmt ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>`]);
    rows.push(['제목', `<input data-key="title" value="${esc(st.title)}" class="wide">`]);
    rows.push(['부제', `<input data-key="subtitle" value="${esc(st.subtitle)}" class="wide">`]);
    return rows.map(([l, h]) => `<div class="orow"><label>${l}</label><div class="octl">${h}</div></div>`).join('') +
      `<div class="ofoot"><span class="ochanged"></span><button type="button" class="oreset">원래대로</button></div>`;
  }
  function changedList(c, st) {
    const b = c.initial, out = [];
    const names = { type: '차트', orientation: '방향', grouping: '배치', labels: '레이블', legend: '범례', color: '색', sort: '정렬', topN: '상위 N', agg: '집계', fmt: '형식', ref: '참조선', min: '최솟값', max: '최댓값', title: '제목', subtitle: '부제', donut: '도넛', swatch: '색상' };
    for (const k of Object.keys(names)) if (String(st[k]) !== String(b[k]) && !(k === 'swatch' && st.color !== 'primary')) out.push(names[k]);
    return out;
  }

  function setCode(card, role, text) {
    const code = card.querySelector(`[data-role="${role}"] code`);
    if (!code) return;
    code.dataset.raw = text;
    if (code.dataset.hl && window.QlikText) code.innerHTML = window.QlikText.highlight(text, code.closest('details').dataset.lang);
    else code.textContent = text;
  }

  function update(card, c, st, full) {
    const { model, measures } = buildModel(c, st);
    const el = card.querySelector('.chart');
    window.QlikChart.render(el, model, { height: +el.dataset.height || 320 });
    el.dataset.drawn = '1';
    setCode(card, 'expr', expressions(c, st, measures));
    setCode(card, 'rjson', JSON.stringify(applyJson(c.rjson, c, st, measures, true), null, 2));
    setCode(card, 'pjson', JSON.stringify(applyJson(c.pjson, c, st, measures, false), null, 2));
    const changed = changedList(c, st);
    card.classList.toggle('modified', changed.length > 0);
    const box = card.querySelector('.ochanged');
    if (box) box.textContent = changed.length ? `바뀐 옵션: ${changed.join(' · ')} — 아래 표현식·JSON에 반영됐어요` : '원래 설정이에요';
    if (full) { card.querySelector('.opanel').innerHTML = panelHtml(c, st); card.querySelector('.ochanged').textContent = changed.length ? `바뀐 옵션: ${changed.join(' · ')} — 아래 표현식·JSON에 반영됐어요` : '원래 설정이에요'; }
  }

  // 차트 카드마다 연결
  document.querySelectorAll('.card[data-chart]').forEach(card => {
    const c = data[card.dataset.chart];
    if (!c || !c.header) return;
    c.base = { sort: initial(c).sort };
    c.initial = initial(c);
    const st = clone(c.initial);
    card._opt = { c, st };
    card._redraw = () => { if (changedList(c, st).length) update(card, c, st, false); else window.QlikChart.render(card.querySelector('.chart'), c.model, { height: +card.querySelector('.chart').dataset.height || 320 }); };
    const panel = card.querySelector('.opanel');
    const ensure = () => { if (!panel.innerHTML) panel.innerHTML = panelHtml(c, st); };
    card.querySelector('.otoggle')?.addEventListener('click', () => { ensure(); card.classList.toggle('open'); });
    panel.addEventListener('click', e => {
      const b = e.target.closest('button');
      if (!b) return;
      if (b.classList.contains('oreset')) { Object.assign(st, clone(c.initial)); update(card, c, st, true); return; }
      if (b.dataset.swatch) { st.swatch = b.dataset.swatch; update(card, c, st, true); return; }
      const key = b.closest('.seg')?.dataset.key;
      if (!key) return;
      let v = b.dataset.v;
      if (key === 'topN') v = +v; else if (v === 'true' || v === 'false') v = v === 'true';
      st[key] = v;
      if (key === 'type' && v === 'combochart') st.labels = false;
      update(card, c, st, true);
    });
    let typing;
    panel.addEventListener('input', e => {
      const key = e.target.dataset.key;
      if (!key) return;
      st[key] = e.target.value;
      clearTimeout(typing);
      typing = setTimeout(() => update(card, c, st, e.target.tagName === 'SELECT'), 250);
    });
  });
})();
