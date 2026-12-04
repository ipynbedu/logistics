// 머신러닝 보고서: 내 PC의 Ollama로 그래프 요약 · 내 데이터 설정 만들기
(() => {
  document.querySelectorAll('.llm-go').forEach(btn => btn.addEventListener('click', async () => {
    const box = btn.closest('.panel').querySelector('.llm-out');
    const model = btn.closest('.llmrun').querySelector('.llm-model').value.trim() || 'gemma4:e2b';
    box.hidden = false; box.textContent = `${model} 모델로 요약하는 중…`; btn.disabled = true;
    try {
      const res = await fetch('http://localhost:11434/api/generate', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model, prompt: btn.dataset.prompt, stream: false, options: { temperature: 0.2 } }) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      box.textContent = data.response || '(빈 응답)';
    } catch (e) {
      box.textContent = `Ollama에 연결하지 못했어요 (${e.message}).\n· Ollama가 켜져 있는지, 모델 이름이 맞는지 확인하세요.\n· 브라우저에서 부르려면 환경 변수 OLLAMA_ORIGINS=* 로 Ollama를 다시 켜야 해요.\n· 위 프롬프트를 복사해 OllamaCodeDesk나 다른 LLM에 붙여 넣어도 돼요.`;
    } finally { btn.disabled = false; }
  }));
  const out = document.getElementById('f-out');
  if (!out) return;
  const v = id => document.getElementById(id).value.trim();
  const list = s => s.split(',').map(x => x.trim()).filter(Boolean);
  function render() {
    const kind = v('f-kind'), feats = list(v('f-feats')), cats = list(v('f-cats'));
    const label = v('f-label') || 'my_label';
    const metric = kind === 'reg' ? 'mae' : kind === 'clf' ? 'f1' : 'accuracy';
    const lines = [
      'CONFIG = dict(',
      `    FEATURES=${JSON.stringify(feats.length ? feats : ['col_a', 'col_b']).replace(/"/g, "'")},`,
      `    LABEL='${label}',`,
      "    SCALER='none',",
      "    MODEL='linear',          # 먼저 단순한 모델로 기준 점수 → 'rf' / 'hgb'",
    ];
    if (kind === 'clf') {
      const th = v('f-miss') === 'miss' ? 0.3 : v('f-miss') === 'false' ? 0.7 : 0.5;
      lines.push(`    THRESHOLD=${th},          # ${v('f-miss') === 'miss' ? '놓치는 게 더 손해 → 기준을 낮춤' : v('f-miss') === 'false' ? '헛경보가 더 손해 → 기준을 높임' : '기본값'}`);
      lines.push(`    CLASS_WEIGHT=${v('f-miss') === 'miss' ? "'balanced'" : 'None'},`);
    } else if (kind === 'multi') lines.push('    CLASS_WEIGHT=None,');
    lines.push('    SEED=42,', ')', '', `CATS = ${JSON.stringify(cats).replace(/"/g, "'")}   # 도구 셀: 글자 범주 열`,
      `# 평가 지표: ${metric}  ·  나누기: ${v('f-time') === 'yes' ? '시간순(도구 셀 run_experiment 의 나누기를 시계열 버전으로)' : '무작위 80/20'}`,
      '# 체크: 예측 시점 이후에 생기는 열·정답을 계산하는 재료·식별자는 FEATURES 에서 뺐나요?');
    out.textContent = lines.join('\n');
  }
  document.querySelectorAll('.form input, .form select').forEach(el => el.addEventListener('input', render));
  document.getElementById('f-copy').addEventListener('click', async () => { try { await navigator.clipboard.writeText(out.textContent); } catch { } });
  render();
})();
