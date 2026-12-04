// ─────────────────────────────────────────────────────────────────────────────
// 미리보기 차트 렌더러 (의존성 없음, SVG). 서버가 만든 미리보기 모델(QlikPreviewModel DTO)을 그린다.
// 데스크톱 앱의 QlikChartPreview(WPF)와 같은 규칙: 색상 모드·정렬·기준선·박스 플롯 등.
// ─────────────────────────────────────────────────────────────────────────────
(function (global) {
  const PALETTE = ['#3182F6', '#FF8A3D', '#18C08F', '#F04452', '#8B5CF6', '#FFC342',
                   '#14B8C4', '#E26EB4', '#8FA33E', '#9A8C7E', '#5E6ED8', '#C96A3A'];
  const SVG_NS = 'http://www.w3.org/2000/svg';
  const measureCanvas = document.createElement('canvas').getContext('2d');

  const css = (name, fallback) =>
    getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;

  function el(tag, attrs = {}, parent) {
    const node = document.createElementNS(SVG_NS, tag);
    for (const [key, value] of Object.entries(attrs)) if (value !== undefined && value !== null) node.setAttribute(key, value);
    if (parent) parent.appendChild(node);
    return node;
  }

  function textWidth(text, size = 11, weight = 400) {
    measureCanvas.font = `${weight} ${size}px Pretendard, -apple-system, "Malgun Gothic", sans-serif`;
    return measureCanvas.measureText(String(text ?? '')).width;
  }

  function trimText(text, maxWidth, size = 11) {
    text = String(text ?? '');
    if (textWidth(text, size) <= maxWidth) return text;
    while (text.length > 1 && textWidth(text + '…', size) > maxWidth) text = text.slice(0, -1);
    return text + '…';
  }

  function label(parent, x, y, text, { size = 11, color, anchor = 'start', weight = 400, baseline = 'middle', maxWidth } = {}) {
    const node = el('text', {
      x, y, 'font-size': size, 'font-weight': weight, fill: color || css('--chart-text', '#6B7684'),
      'text-anchor': anchor, 'dominant-baseline': baseline
    }, parent);
    node.textContent = maxWidth ? trimText(text, maxWidth, size) : text;
    if (maxWidth && node.textContent !== String(text)) el('title', {}, node).textContent = text;
    return node;
  }

  // ── 숫자 형식 (qNumFormat.qFmt 근사) ──────────────────────────────────────
  function format(value, fmt) {
    if (value === null || value === undefined || !isFinite(value)) return '-';
    if (!fmt) return Math.abs(value) < 100 && !Number.isInteger(value)
      ? value.toLocaleString('ko-KR', { maximumFractionDigits: 2 })
      : Math.round(value).toLocaleString('ko-KR');
    const percent = fmt.includes('%');
    const dot = fmt.indexOf('.');
    const decimals = dot < 0 ? 0 : (fmt.slice(dot + 1).match(/^[0#]+/) || [''])[0].length;
    const grouping = fmt.includes(',');
    const number = percent ? value * 100 : value;
    const prefix = fmt.trim().startsWith('₩') ? '₩' : fmt.trim().startsWith('$') ? '$' : '';
    return prefix + number.toLocaleString('ko-KR', { minimumFractionDigits: decimals, maximumFractionDigits: decimals, useGrouping: grouping }) + (percent ? '%' : '');
  }

  function compact(value, fmt) {
    if (fmt && fmt.includes('%')) return format(value, fmt);
    const abs = Math.abs(value);
    if (abs >= 1e8) return (value / 1e8).toLocaleString('ko-KR', { maximumFractionDigits: 1 }) + '억';
    if (abs >= 1e4) return (value / 1e4).toLocaleString('ko-KR', { maximumFractionDigits: 1 }) + '만';
    if (abs >= 100 || Number.isInteger(value)) return Math.round(value).toLocaleString('ko-KR');
    return value.toLocaleString('ko-KR', { maximumFractionDigits: 2 });
  }

  function niceNumber(value, round) {
    if (value <= 0) return 1;
    const exponent = Math.floor(Math.log10(value));
    const fraction = value / Math.pow(10, exponent);
    const nice = round
      ? (fraction < 1.5 ? 1 : fraction < 3 ? 2 : fraction < 7 ? 5 : 10)
      : (fraction <= 1 ? 1 : fraction <= 2 ? 2 : fraction <= 5 ? 5 : 10);
    return nice * Math.pow(10, exponent);
  }

  function niceScale(min, max, ticks = 4) {
    if (!isFinite(min) || !isFinite(max)) { min = 0; max = 1; }
    if (Math.abs(max - min) < 1e-12) { if (Math.abs(max) < 1e-12) max = 1; else if (max > 0) min = 0; else max = 0; }
    const step = niceNumber(niceNumber(max - min, false) / ticks, true);
    return { min: Math.floor(min / step) * step, max: Math.ceil(max / step) * step, step };
  }

  // 옵션에서 지정한 측정값 축 범위(measureAxis min/max)를 반영
  function forcedScale(model, scale) {
    const min = typeof model.axisMin === 'number' ? model.axisMin : scale.min;
    const max = typeof model.axisMax === 'number' ? model.axisMax : scale.max;
    if (min === scale.min && max === scale.max) return scale;
    if (!(max > min)) return scale;
    const step = niceNumber((max - min) / 4, true);
    return { min, max, step };
  }

  const ticksOf = scale => {
    const result = [];
    for (let value = scale.min; value <= scale.max + scale.step * 0.001; value += scale.step)
      result.push(Math.abs(value) < scale.step * 1e-9 ? 0 : value);
    return result;
  };

  // ── 색상 규칙 (데스크톱과 동일) ─────────────────────────────────────────
  function colorFor(model, seriesIndex, category) {
    const series = model.series[seriesIndex];
    const perCategory = model.type === 'piechart' || model.type === 'treemap';
    switch (model.colorMode) {
      case 'primary': return model.primaryColor || PALETTE[0];
      case 'byExpression': return (category >= 0 && series?.pointColors?.[category]) || model.primaryColor || PALETTE[0];
      case 'byMeasure': {
        if (!series || category < 0) return PALETTE[0];
        const values = series.values.filter(v => v !== null);
        const value = series.values[category];
        if (!values.length || value === null) return PALETTE[0];
        const min = Math.min(...values), max = Math.max(...values);
        const t = max - min < 1e-12 ? 1 : (value - min) / (max - min);
        const mix = (a, b) => Math.round(a + (b - a) * t);
        return `rgb(${mix(198, 31)},${mix(219, 95)},${mix(239, 168)})`;
      }
      case 'byDimension':
        if (model.seriesAreDimension && !model.colorByFirstDimension) return PALETTE[seriesIndex % PALETTE.length];
        return PALETTE[(category >= 0 ? category : seriesIndex) % PALETTE.length];
      default:
        if (perCategory && category >= 0) return PALETTE[category % PALETTE.length];
        return PALETTE[(model.series.length > 1 ? seriesIndex : 0) % PALETTE.length];
    }
  }

  const legendBySeries = model => model.series.length > 1 && (
    model.colorMode === 'auto' || model.colorMode === 'byMultiple' || !model.colorMode ||
    (model.colorMode === 'byDimension' && model.seriesAreDimension && !model.colorByFirstDimension));

  function legend(container, items) {
    if (!items.length) return;
    const box = document.createElement('div');
    box.className = 'chart-legend';
    for (const item of items) {
      const entry = document.createElement('span');
      entry.innerHTML = `<i style="background:${item.color}"></i>`;
      entry.append(document.createTextNode(item.name));
      box.appendChild(entry);
    }
    container.appendChild(box);
  }

  function message(container, text) {
    const box = document.createElement('div');
    box.className = 'chart-empty';
    box.textContent = text;
    container.appendChild(box);
  }

  // ── 진입점 ────────────────────────────────────────────────────────────
  function render(container, model, options = {}) {
    container.innerHTML = '';
    if (!model) { message(container, options.emptyText || '표시할 시각화가 없어요.'); return; }
    if (model.message) { message(container, model.message); return; }
    const width = Math.max(240, container.clientWidth || 480);
    const height = options.height || 300;
    const type = model.type;
    if (type === 'kpi' || type === 'gauge') return drawKpi(container, model, height);
    if (type === 'table' || type === 'pivot-table' || type === 'sn-table' || type === 'sn-pivot-table') return drawTable(container, model, height);

    const svg = el('svg', { width, height, viewBox: `0 0 ${width} ${height}`, class: 'chart-svg', role: 'img' });
    container.appendChild(svg);
    const area = { x: 0, y: 8, w: width, h: height - 8 };
    if (type === 'piechart') drawPie(svg, model, area, container);
    else if (type === 'scatterplot') drawScatter(svg, model, area);
    else if (type === 'treemap') drawTreemap(svg, model, area);
    else if (type === 'boxplot' || type === 'distributionplot') drawDistribution(svg, model, area);
    else if (!model.categories.length || !model.series.length) { container.innerHTML = ''; message(container, '표시할 데이터가 없어요.'); }
    else if (model.horizontal && type === 'barchart') drawHorizontalBars(svg, model, area);
    else drawCartesian(svg, model, area);

    if (['barchart', 'linechart', 'combochart'].includes(type) && legendBySeries(model) && model.showLegend !== false)
      legend(container, model.series.map((s, i) => ({ name: s.name, color: colorFor(model, i, -1) })));
  }

  function valueRange(seriesList, stacked, count) {
    let min = 0, max = 0;
    if (stacked) {
      for (let i = 0; i < count; i++) {
        let pos = 0, neg = 0;
        for (const s of seriesList) { const v = s.values[i]; if (v > 0) pos += v; else if (v < 0) neg += v; }
        max = Math.max(max, pos); min = Math.min(min, neg);
      }
    } else for (const s of seriesList) for (const v of s.values) if (v !== null) { max = Math.max(max, v); min = Math.min(min, v); }
    return { min, max };
  }

  function drawGrid(svg, plot, scale, map, fmt, side = 'left') {
    const grid = css('--chart-grid', '#F2F4F6');
    for (const tick of ticksOf(scale)) {
      const y = map(tick);
      if (side === 'left') el('line', { x1: plot.x, x2: plot.x + plot.w, y1: y, y2: y, stroke: grid }, svg);
      label(svg, side === 'left' ? plot.x - 8 : plot.x + plot.w + 8, y, compact(tick, fmt), { size: 10, anchor: side === 'left' ? 'end' : 'start' });
    }
  }

  function drawCartesian(svg, model, area) {
    const count = model.categories.length;
    const primary = model.series.filter(s => s.axis === 0);
    const secondary = model.series.filter(s => s.axis !== 0);
    const bars = model.series.filter(s => s.kind === 'bar');
    const stacked = model.stacked && bars.length > 1;
    let r0 = valueRange(primary.filter(s => s.kind === 'bar'), stacked, count);
    const lines0 = valueRange(primary.filter(s => s.kind !== 'bar'), false, count);
    r0 = { min: Math.min(r0.min, lines0.min), max: Math.max(r0.max, lines0.max) };
    for (const line of model.referenceLines) if (line.value !== null) { r0.min = Math.min(r0.min, line.value); r0.max = Math.max(r0.max, line.value); }
    const s0 = forcedScale(model, niceScale(r0.min, r0.max));
    const r1 = valueRange(secondary, false, count);
    const s1 = secondary.length ? niceScale(r1.min, r1.max) : null;
    const fmt0 = primary[0]?.format, fmt1 = secondary[0]?.format;
    const left = Math.max(...ticksOf(s0).map(t => textWidth(compact(t, fmt0), 10))) + 14;
    const right = s1 ? Math.max(...ticksOf(s1).map(t => textWidth(compact(t, fmt1), 10))) + 14 : 8;
    const plot = { x: area.x + left, y: area.y + 6, w: Math.max(20, area.w - left - right), h: Math.max(20, area.h - 32) };
    const y0 = v => plot.y + plot.h - (Math.min(Math.max(v, s0.min), s0.max) - s0.min) / (s0.max - s0.min) * plot.h;
    const y1 = v => plot.y + plot.h - (v - s1.min) / (s1.max - s1.min) * plot.h;
    drawGrid(svg, plot, s0, y0, fmt0);
    if (s1) drawGrid(svg, plot, s1, y1, fmt1, 'right');
    const zero = y0(Math.min(Math.max(0, s0.min), s0.max));
    el('line', { x1: plot.x, x2: plot.x + plot.w, y1: zero, y2: zero, stroke: css('--chart-axis', '#D1D6DB') }, svg);

    const slot = plot.w / count;
    if (bars.length) {
      const group = slot * 0.66;
      const barWidth = stacked ? group : group / bars.length;
      for (let c = 0; c < count; c++) {
        let pos = 0, neg = 0;
        bars.forEach((series, b) => {
          const value = series.values[c];
          if (value === null) return;
          const si = model.series.indexOf(series);
          const map = series.axis === 0 || !s1 ? y0 : y1;
          let x, ya, yb;
          if (stacked) {
            x = plot.x + slot * c + (slot - group) / 2;
            const start = value >= 0 ? pos : neg; const end = start + value;
            if (value >= 0) pos = end; else neg = end;
            ya = map(start); yb = map(end);
          } else {
            x = plot.x + slot * c + (slot - group) / 2 + barWidth * b;
            const scale = series.axis === 0 || !s1 ? s0 : s1;
            ya = map(Math.min(Math.max(0, scale.min), scale.max)); yb = map(value);
          }
          const h = Math.max(1, Math.abs(yb - ya));
          const rect = el('rect', { x: x + 1, y: Math.min(ya, yb), width: Math.max(1, barWidth - 2), height: h, rx: Math.min(6, barWidth / 4), fill: colorFor(model, si, c) }, svg);
          el('title', {}, rect).textContent = `${model.categories[c]} · ${series.name}: ${format(value, series.format)}`;
          if (model.showLabels && !stacked && barWidth >= 18)
            label(svg, x + barWidth / 2, value >= 0 ? Math.min(ya, yb) - 8 : Math.max(ya, yb) + 10, compact(value, series.format), { size: 10, anchor: 'middle', color: css('--chart-strong', '#333D4B') });
        });
      }
    }
    model.series.forEach((series, si) => {
      if (series.kind === 'bar') return;
      const map = series.axis === 0 || !s1 ? y0 : y1;
      const color = colorFor(model, si, -1);
      const points = series.values.map((v, c) => v === null ? null : [plot.x + slot * (c + 0.5), map(v)]);
      let d = '';
      points.forEach((p, i) => { if (!p) return; d += (i === 0 || !points[i - 1] ? 'M' : 'L') + p[0].toFixed(1) + ',' + p[1].toFixed(1); });
      el('path', { d, fill: 'none', stroke: color, 'stroke-width': 2.4, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' }, svg);
      if (model.showMarkers || count <= 24)
        points.forEach((p, c) => {
          if (!p) return;
          const dot = el('circle', { cx: p[0], cy: p[1], r: 3.4, fill: model.colorMode === 'byExpression' ? colorFor(model, si, c) : color, stroke: css('--card', '#fff'), 'stroke-width': 1.5 }, svg);
          el('title', {}, dot).textContent = `${model.categories[c]} · ${series.name}: ${format(series.values[c], series.format)}`;
        });
    });
    for (const line of model.referenceLines) {
      if (line.value === null) continue;
      const y = y0(line.value);
      el('line', { x1: plot.x, x2: plot.x + plot.w, y1: y, y2: y, stroke: '#FF8A3D', 'stroke-dasharray': '5 4', 'stroke-width': 1.4 }, svg);
      label(svg, plot.x + plot.w - 4, y - 9, `${line.label} ${compact(line.value, fmt0)}`, { size: 10, anchor: 'end', color: '#FF8A3D', weight: 600 });
    }
    const step = Math.max(1, Math.ceil(Math.min(Math.max(...model.categories.map(c => textWidth(c, 10))) + 10, 80) / Math.max(1, slot)));
    for (let c = 0; c < count; c += step)
      label(svg, plot.x + slot * (c + 0.5), plot.y + plot.h + 14, model.categories[c], { size: 10, anchor: 'middle', maxWidth: slot * step - 4 });
  }

  function drawHorizontalBars(svg, model, area) {
    const count = model.categories.length;
    const bars = model.series;
    const stacked = model.stacked && bars.length > 1;
    const r = valueRange(bars, stacked, count);
    for (const line of model.referenceLines) if (line.value !== null) { r.min = Math.min(r.min, line.value); r.max = Math.max(r.max, line.value); }
    const scale = forcedScale(model, niceScale(r.min, r.max));
    const fmt = bars[0]?.format;
    const labelWidth = Math.min(area.w * 0.32, Math.max(...model.categories.map(c => textWidth(c, 11))) + 12);
    const plot = { x: area.x + labelWidth, y: area.y, w: Math.max(20, area.w - labelWidth - 10), h: Math.max(20, area.h - 24) };
    const X = v => plot.x + (Math.min(Math.max(v, scale.min), scale.max) - scale.min) / (scale.max - scale.min) * plot.w;
    for (const tick of ticksOf(scale)) {
      el('line', { x1: X(tick), x2: X(tick), y1: plot.y, y2: plot.y + plot.h, stroke: css('--chart-grid', '#F2F4F6') }, svg);
      label(svg, X(tick), plot.y + plot.h + 12, compact(tick, fmt), { size: 10, anchor: 'middle' });
    }
    const slot = plot.h / count, group = slot * 0.66, barHeight = stacked ? group : group / bars.length;
    for (let c = 0; c < count; c++) {
      label(svg, plot.x - 8, plot.y + slot * (c + 0.5), model.categories[c], { size: 11, anchor: 'end', maxWidth: labelWidth - 12 });
      let pos = 0, neg = 0;
      bars.forEach((series, b) => {
        const value = series.values[c];
        if (value === null) return;
        let y, xa, xb;
        if (stacked) { y = plot.y + slot * c + (slot - group) / 2; const s = value >= 0 ? pos : neg; const e = s + value; if (value >= 0) pos = e; else neg = e; xa = X(s); xb = X(e); }
        else { y = plot.y + slot * c + (slot - group) / 2 + barHeight * b; xa = X(Math.min(Math.max(0, scale.min), scale.max)); xb = X(value); }
        const rect = el('rect', { x: Math.min(xa, xb), y: y + 1, width: Math.max(1, Math.abs(xb - xa)), height: Math.max(1, barHeight - 2), rx: Math.min(6, barHeight / 4), fill: colorFor(model, b, c) }, svg);
        el('title', {}, rect).textContent = `${model.categories[c]} · ${series.name}: ${format(value, series.format)}`;
        if (model.showLabels && !stacked && barHeight >= 12) label(svg, Math.max(xa, xb) + 6, y + barHeight / 2, compact(value, series.format), { size: 10, color: css('--chart-strong', '#333D4B') });
      });
    }
  }

  function drawPie(svg, model, area, container) {
    const series = model.series[0];
    if (!series) return message(container, '표시할 데이터가 없어요.');
    const slices = model.categories.map((labelText, i) => ({ label: labelText, value: series.values[i], i })).filter(s => s.value > 0);
    const total = slices.reduce((sum, s) => sum + s.value, 0);
    if (!slices.length) { container.innerHTML = ''; return message(container, '양수 값이 없어 파이 차트를 그릴 수 없어요.'); }
    const legendWidth = Math.min(area.w * 0.42, 170);
    const radius = Math.max(20, Math.min(area.w - legendWidth, area.h) / 2 - 8);
    const cx = area.x + (area.w - legendWidth) / 2, cy = area.y + area.h / 2;
    const inner = model.donut ? radius * 0.58 : 0;
    let angle = -Math.PI / 2;
    const point = (r, a) => [cx + r * Math.cos(a), cy + r * Math.sin(a)];
    for (const slice of slices) {
      const sweep = slice.value / total * Math.PI * 2;
      const color = colorFor(model, 0, slice.i);
      let node;
      if (sweep >= Math.PI * 2 - 1e-6) {
        node = el('circle', { cx, cy, r: radius, fill: color }, svg);
        if (inner) el('circle', { cx, cy, r: inner, fill: css('--card', '#fff') }, svg);
      } else {
        const large = sweep > Math.PI ? 1 : 0;
        const [x1, y1] = point(radius, angle), [x2, y2] = point(radius, angle + sweep);
        let d;
        if (inner) {
          const [x3, y3] = point(inner, angle + sweep), [x4, y4] = point(inner, angle);
          d = `M${x4},${y4} L${x1},${y1} A${radius},${radius} 0 ${large} 1 ${x2},${y2} L${x3},${y3} A${inner},${inner} 0 ${large} 0 ${x4},${y4} Z`;
        } else d = `M${cx},${cy} L${x1},${y1} A${radius},${radius} 0 ${large} 1 ${x2},${y2} Z`;
        node = el('path', { d, fill: color, stroke: css('--card', '#fff'), 'stroke-width': 2 }, svg);
      }
      el('title', {}, node).textContent = `${slice.label}: ${format(slice.value, series.format)} (${(slice.value / total * 100).toFixed(1)}%)`;
      angle += sweep;
    }
    if (model.donut) {
      label(svg, cx, cy - 8, '합계', { size: 10, anchor: 'middle' });
      label(svg, cx, cy + 10, compact(total, series.format), { size: 15, anchor: 'middle', weight: 700, color: css('--chart-strong', '#191F28') });
    }
    let y = area.y + Math.max(8, area.h / 2 - slices.length * 10);
    const lx = area.x + area.w - legendWidth + 8;
    for (const slice of slices.slice(0, 12)) {
      el('rect', { x: lx, y: y - 5, width: 10, height: 10, rx: 3, fill: colorFor(model, 0, slice.i) }, svg);
      label(svg, lx + 16, y, `${slice.label}  ${(slice.value / total * 100).toFixed(1)}%`, { size: 11, maxWidth: legendWidth - 24 });
      y += 20;
    }
  }

  function drawScatter(svg, model, area) {
    const pts = model.points.filter(p => p.x !== null && p.y !== null);
    if (!pts.length) return label(svg, area.w / 2, area.h / 2, '표시할 점이 없어요.', { anchor: 'middle' });
    const xs = niceScale(Math.min(0, ...pts.map(p => p.x)), Math.max(...pts.map(p => p.x)));
    const ys = niceScale(Math.min(0, ...pts.map(p => p.y)), Math.max(...pts.map(p => p.y)));
    const fx = model.series[0]?.format, fy = model.series[1]?.format;
    const left = Math.max(...ticksOf(ys).map(t => textWidth(compact(t, fy), 10))) + 14;
    const plot = { x: area.x + left, y: area.y + 4, w: area.w - left - 10, h: area.h - 46 };
    const X = v => plot.x + (v - xs.min) / (xs.max - xs.min) * plot.w;
    const Y = v => plot.y + plot.h - (v - ys.min) / (ys.max - ys.min) * plot.h;
    drawGrid(svg, plot, ys, Y, fy);
    for (const t of ticksOf(xs)) {
      el('line', { x1: X(t), x2: X(t), y1: plot.y, y2: plot.y + plot.h, stroke: css('--chart-grid', '#F2F4F6') }, svg);
      label(svg, X(t), plot.y + plot.h + 12, compact(t, fx), { size: 10, anchor: 'middle' });
    }
    label(svg, plot.x + plot.w / 2, plot.y + plot.h + 32, `X · ${model.xLabel}    Y · ${model.yLabel}`, { size: 10.5, anchor: 'middle' });
    const sizes = pts.map(p => p.size).filter(v => v !== null);
    const sizeMax = sizes.length ? Math.max(...sizes) : 1;
    for (const p of pts) {
      const r = p.size === null || sizeMax <= 0 ? 6 : 4 + Math.sqrt(Math.max(0, p.size) / sizeMax) * 14;
      const color = p.color || colorFor(model, 0, -1);
      const dot = el('circle', { cx: X(p.x), cy: Y(p.y), r, fill: color, 'fill-opacity': 0.75, stroke: color }, svg);
      el('title', {}, dot).textContent = `${p.label}: X ${format(p.x, fx)}, Y ${format(p.y, fy)}`;
      if (pts.length <= 12) label(svg, X(p.x) + r + 4, Y(p.y) - r, p.label, { size: 10, maxWidth: 90 });
    }
  }

  function drawTreemap(svg, model, area) {
    const series = model.series[0];
    const items = model.categories.map((l, i) => ({ label: l, value: series?.values[i], i })).filter(x => x.value > 0).sort((a, b) => b.value - a.value);
    if (!items.length) return label(svg, area.w / 2, area.h / 2, '양수 값이 없어 트리맵을 그릴 수 없어요.', { anchor: 'middle' });
    const layout = (list, r) => {
      if (!list.length || r.w < 1 || r.h < 1) return;
      if (list.length === 1) {
        const it = list[0];
        el('rect', { x: r.x + 1, y: r.y + 1, width: Math.max(0, r.w - 2), height: Math.max(0, r.h - 2), rx: 8, fill: colorFor(model, 0, it.i) }, svg);
        if (r.w > 40 && r.h > 24) {
          label(svg, r.x + 10, r.y + 16, it.label, { size: 11.5, weight: 700, color: '#fff', maxWidth: r.w - 16 });
          if (r.h > 40) label(svg, r.x + 10, r.y + 34, compact(it.value, series.format), { size: 10.5, color: 'rgba(255,255,255,.9)' });
        }
        return;
      }
      const total = list.reduce((s, x) => s + x.value, 0);
      let half = 0, split = 0;
      while (split < list.length - 1 && half + list[split].value <= total / 2) half += list[split++].value;
      if (split === 0) { half = list[0].value; split = 1; }
      const ratio = half / total;
      if (r.w >= r.h) { layout(list.slice(0, split), { x: r.x, y: r.y, w: r.w * ratio, h: r.h }); layout(list.slice(split), { x: r.x + r.w * ratio, y: r.y, w: r.w * (1 - ratio), h: r.h }); }
      else { layout(list.slice(0, split), { x: r.x, y: r.y, w: r.w, h: r.h * ratio }); layout(list.slice(split), { x: r.x, y: r.y + r.h * ratio, w: r.w, h: r.h * (1 - ratio) }); }
    };
    layout(items, area);
  }

  function drawDistribution(svg, model, area) {
    const boxes = model.boxes;
    if (!boxes.length) return label(svg, area.w / 2, area.h / 2, '표시할 분포가 없어요.', { anchor: 'middle' });
    const isBox = model.type === 'boxplot';
    const fmt = model.series[0]?.format;
    const all = boxes.flatMap(b => [...b.points, b.whiskerLow, b.whiskerHigh, b.boxStart, b.boxEnd]).filter(v => v !== null);
    const scale = niceScale(Math.min(...all), Math.max(...all));
    const left = Math.max(...ticksOf(scale).map(t => textWidth(compact(t, fmt), 10))) + 14;
    const plot = { x: area.x + left, y: area.y + 4, w: area.w - left - 8, h: area.h - 30 };
    const Y = v => plot.y + plot.h - (v - scale.min) / (scale.max - scale.min) * plot.h;
    drawGrid(svg, plot, scale, Y, fmt);
    const slot = plot.w / boxes.length;
    const bw = Math.min(Math.max(slot * 0.46, 8), 64);
    boxes.forEach((box, i) => {
      const color = colorFor(model, 0, model.colorMode === 'byDimension' ? i : -1);
      const cx = plot.x + slot * (i + 0.5);
      if (isBox || model.distributionShowBox) {
        const top = Y(isBox ? box.boxEnd : box.whiskerHigh), bottom = Y(isBox ? box.boxStart : box.whiskerLow);
        el('rect', { x: cx - bw / 2, y: top, width: bw, height: Math.max(1, bottom - top), rx: 6, fill: color, 'fill-opacity': isBox ? 0.22 : 0.12, stroke: isBox ? color : 'none', 'stroke-width': 1.6 }, svg);
      }
      if (isBox) {
        const cap = bw * 0.45;
        for (const [a, b] of [[box.boxEnd, box.whiskerHigh], [box.boxStart, box.whiskerLow]]) el('line', { x1: cx, x2: cx, y1: Y(a), y2: Y(b), stroke: color, 'stroke-width': 1.6 }, svg);
        for (const v of [box.whiskerHigh, box.whiskerLow]) el('line', { x1: cx - cap / 2, x2: cx + cap / 2, y1: Y(v), y2: Y(v), stroke: color, 'stroke-width': 1.6 }, svg);
        el('line', { x1: cx - bw / 2, x2: cx + bw / 2, y1: Y(box.middle), y2: Y(box.middle), stroke: css('--chart-strong', '#191F28'), 'stroke-width': 2.4 }, svg);
        for (const o of box.outliers) if (o !== null) el('circle', { cx, cy: Y(o), r: 3.6, fill: 'none', stroke: color, 'stroke-width': 1.5 }, svg);
        if (boxes.length <= 6) label(svg, cx + bw / 2 + 6, Y(box.middle), compact(box.middle, fmt), { size: 10, color: css('--chart-strong', '#333D4B') });
      } else if (model.distributionShowPoints) {
        const spread = Math.min(bw, slot * 0.6) / 2;
        box.points.forEach((p, k) => { if (p !== null) el('circle', { cx: cx + (((k * 0.618034) % 1) - 0.5) * 2 * spread, cy: Y(p), r: 3, fill: color, 'fill-opacity': 0.8 }, svg); });
      }
      label(svg, cx, plot.y + plot.h + 14, box.label, { size: 10, anchor: 'middle', maxWidth: slot - 4 });
    });
  }

  function drawKpi(container, model, height) {
    const main = model.series[0];
    const box = document.createElement('div');
    box.className = 'chart-kpi';
    box.style.minHeight = height + 'px';
    if (!main) { message(container, 'KPI 측정값이 없어요.'); return; }
    const value = main.values[0];
    let html = `<div class="kpi-label">${escapeHtml(main.name)}</div><div class="kpi-value" style="${main.pointColors?.[0] ? `color:${main.pointColors[0]}` : ''}">${escapeHtml(format(value, main.format))}</div>`;
    const comparison = model.series[1];
    if (comparison) {
      const cv = comparison.values[0];
      const delta = cv ? value / cv - 1 : null;
      const cls = delta === null ? '' : delta >= 0 ? 'up' : 'down';
      html += `<div class="kpi-compare ${cls}">${delta === null ? '' : `${delta >= 0 ? '▲' : '▼'} ${Math.abs(delta * 100).toFixed(1)}%  `}${escapeHtml(comparison.name)} ${escapeHtml(format(cv, comparison.format))}</div>`;
    }
    box.innerHTML = html;
    container.appendChild(box);
  }

  function drawTable(container, model, height) {
    if (!model.tableHeaders.length) return message(container, '표시할 열이 없어요.');
    const wrap = document.createElement('div');
    wrap.className = 'chart-table';
    wrap.style.maxHeight = height + 'px';
    const dims = model.tableDimensionCount;
    let html = '<table><thead><tr>' + model.tableHeaders.map((h, i) => `<th class="${i >= dims ? 'num' : ''}">${escapeHtml(h)}</th>`).join('') + '</tr></thead><tbody>';
    model.tableRows.forEach((row, r) => {
      const total = r === 0 && dims > 0 && row[0] === '합계';
      html += `<tr class="${total ? 'total' : ''}">` + row.map((cell, i) => `<td class="${i >= dims ? 'num' : ''}">${escapeHtml(cell)}</td>`).join('') + '</tr>';
    });
    wrap.innerHTML = html + '</tbody></table>';
    container.appendChild(wrap);
  }

  function escapeHtml(text) {
    return String(text ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  }

  global.QlikChart = { render, format, compact, escapeHtml };
})(window);
