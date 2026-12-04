// 차트는 화면에 보일 때 그리고(QlikChart · 클릭센스 미리보기 모델), 코드는 펼칠 때 구문 강조한다.
(() => {
  const themeKey = 'qviz-theme';
  try { const saved = localStorage.getItem(themeKey); if (saved) document.documentElement.dataset.theme = saved; } catch { }
  const modelsNode = document.getElementById('models');
  const models = modelsNode ? JSON.parse(modelsNode.textContent) : {};
  const draw = el => {
    const entry = models[el.dataset.id];
    const card = el.closest('.card');
    if (card && card._redraw) { card._redraw(); el.dataset.drawn = '1'; return; }
    const model = entry && entry.model !== undefined && entry.header ? entry.model : entry;
    if (!window.QlikChart) { el.textContent = '차트 렌더러를 불러오지 못했어요.'; return; }
    window.QlikChart.render(el, model, { height: +el.dataset.height || 320, emptyText: '그릴 데이터가 없어요' });
    el.dataset.drawn = '1';
  };
  const charts = [...document.querySelectorAll('.chart[data-id]')];
  if ('IntersectionObserver' in window) {
    const io = new IntersectionObserver(entries => entries.forEach(e => { if (e.isIntersecting) { draw(e.target); io.unobserve(e.target); } }), { rootMargin: '400px' });
    charts.forEach(el => io.observe(el));
  } else charts.forEach(draw);
  // 화면 밖·숨은 탭에서도 결국 모두 그려지도록: 잠시 뒤 남은 차트를 조금씩 그린다
  setTimeout(() => charts.filter(el => !el.dataset.drawn).forEach((el, i) => setTimeout(() => { if (!el.dataset.drawn) draw(el); }, i * 40)), 1500);
  let timer = null, width = innerWidth;
  addEventListener('resize', () => {
    if (Math.abs(innerWidth - width) < 40) return;
    width = innerWidth; clearTimeout(timer);
    timer = setTimeout(() => charts.filter(el => el.dataset.drawn).forEach(draw), 250);
  });
  document.querySelector('.theme')?.addEventListener('click', () => {
    const dark = matchMedia('(prefers-color-scheme: dark)').matches;
    const now = document.documentElement.dataset.theme || (dark ? 'dark' : 'light');
    const next = now === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = next;
    try { localStorage.setItem(themeKey, next); } catch { }
    charts.filter(el => el.dataset.drawn).forEach(draw);
  });
  document.querySelectorAll('details.code').forEach(d => d.addEventListener('toggle', () => {
    const code = d.querySelector('code');
    if (!d.open || code.dataset.hl || !window.QlikText) return;
    code.dataset.raw = code.textContent;
    code.innerHTML = window.QlikText.highlight(code.textContent, d.dataset.lang);
    code.dataset.hl = '1';
  }));
  document.addEventListener('click', async e => {
    const btn = e.target.closest('.copy');
    if (!btn) return;
    e.preventDefault(); e.stopPropagation();
    const code = btn.closest('details').querySelector('code');
    const text = code.dataset.raw || code.textContent;
    try { await navigator.clipboard.writeText(text); }
    catch { const t = document.createElement('textarea'); t.value = text; document.body.appendChild(t); t.select(); document.execCommand('copy'); t.remove(); }
    btn.textContent = '복사됨'; btn.classList.add('done');
    setTimeout(() => { btn.textContent = '복사'; btn.classList.remove('done'); }, 1400);
  });
  // 맨 위로
  const top = document.createElement('button');
  top.className = 'to-top'; top.type = 'button'; top.title = '맨 위로'; top.textContent = '↑';
  top.onclick = () => scrollTo({ top: 0, behavior: 'smooth' });
  document.body.appendChild(top);
  addEventListener('scroll', () => top.classList.toggle('show', scrollY > 600), { passive: true });
  // 사이드 목록: 지금 보는 데이터셋 표시
  const links = [...document.querySelectorAll('.side a')];
  if (links.length && 'IntersectionObserver' in window) {
    const map = new Map(links.map(a => [a.getAttribute('href').slice(1), a]));
    const spy = new IntersectionObserver(entries => entries.forEach(e => {
      if (e.isIntersecting) { links.forEach(a => a.classList.remove('on')); map.get(e.target.id)?.classList.add('on'); }
    }), { rootMargin: '-30% 0px -60% 0px' });
    document.querySelectorAll('.dataset').forEach(s => spy.observe(s));
  }
})();
