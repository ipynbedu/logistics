// ─────────────────────────────────────────────────────────────────────────────
// 텍스트 도구 (의존성 없음): 코드 구문 강조 · 마크다운 렌더링 · 줄 단위 비교(diff)
// ─────────────────────────────────────────────────────────────────────────────
(function (global) {
  const escapeHtml = text => String(text ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));

  // ── 구문 강조: 데스크톱 CodeHighlighter와 같은 규칙 ─────────────────────
  const RULES = {
    qlik: [
      ['comment', /\/\/[^\n]*|\/\*[\s\S]*?\*\/|^[ \t]*REM\b[^;]*;/im],
      ['string', /'(?:[^'\n]|'')*'/],
      ['field', /\[[^\]\n]*\]|"[^"\n]*"/],
      ['variable', /\$\([^)\n]*\)|\{\s*[$1]?\s*<|>\s*\}/],
      ['number', /\b\d+(?:\.\d+)?\b/],
      ['function', /\b[A-Za-z_][\w#]*(?=\s*\()/],
      ['keyword', /\b(?:LOAD|SELECT|SQL|FROM|RESIDENT|INLINE|WHERE|WHILE|GROUP|ORDER|BY|AS|AND|OR|NOT|XOR|LEFT|RIGHT|INNER|OUTER|JOIN|KEEP|CONCATENATE|NOCONCATENATE|MAPPING|CROSSTABLE|INTERVALMATCH|SET|LET|STORE|INTO|DROP|TABLES?|FIELDS?|DISTINCT|TOTAL|THEN|ELSE|ELSEIF|END|FOR|EACH|NEXT|TO|DO|LOOP|UNTIL|SUB|CALL|EXIT|LIB|CONNECT|AUTOGENERATE|QUALIFY|UNQUALIFY|RENAME|NULL|IS|qvd|txt|ooxml|embedded|labels|delimiter)\b/i]
    ],
    json: [
      ['property', /"(?:[^"\\\n]|\\.)*"(?=\s*:)/],
      ['string', /"(?:[^"\\\n]|\\.)*"/],
      ['number', /-?\b\d+(?:\.\d+)?(?:[eE][+-]?\d+)?\b/],
      ['keyword', /\b(?:true|false|null)\b/]
    ],
    javascript: [
      ['comment', /\/\/[^\n]*|\/\*[\s\S]*?\*\//],
      ['string', /`(?:[^`\\]|\\.)*`|'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"/],
      ['number', /\b\d+(?:\.\d+)?\b/],
      ['keyword', /\b(?:import|from|export|default|const|let|var|function|return|await|async|new|if|else|for|of|in|while|class|this|true|false|null|undefined|try|catch|throw|typeof)\b/],
      ['function', /\b[A-Za-z_$][\w$]*(?=\s*\()/]
    ],
    sql: [
      ['comment', /--[^\n]*|\/\*[\s\S]*?\*\//],
      ['string', /'(?:[^'\n]|'')*'/],
      ['number', /\b\d+(?:\.\d+)?\b/],
      ['function', /\b[A-Za-z_]\w*(?=\s*\()/],
      ['keyword', /\b(?:SELECT|FROM|WHERE|GROUP|ORDER|BY|HAVING|JOIN|LEFT|RIGHT|INNER|OUTER|ON|AS|AND|OR|NOT|IN|IS|NULL|INSERT|INTO|VALUES|UPDATE|SET|DELETE|CREATE|TABLE|WITH|UNION|ALL|DISTINCT|CASE|WHEN|THEN|ELSE|END|LIMIT|TOP)\b/i]
    ]
  };
  const COMPILED = {};
  for (const [lang, rules] of Object.entries(RULES)) {
    // 키워드가 대소문자를 가리지 않는 언어(qlik, sql)는 합친 정규식 전체에 i 플래그
    const caseInsensitive = rules.some(([, r]) => r.flags.includes('i'));
    COMPILED[lang] = { rules, regex: new RegExp(rules.map(([, r]) => `(${r.source})`).join('|'), 'gm' + (caseInsensitive ? 'i' : '')) };
  }
  const ALIASES = { qliksense: 'qlik', qvs: 'qlik', script: 'qlik', js: 'javascript', ts: 'javascript', typescript: 'javascript' };

  function highlight(code, language) {
    const lang = ALIASES[(language || '').toLowerCase()] || (language || '').toLowerCase();
    const compiled = COMPILED[lang];
    if (!compiled || code.length > 200000) return escapeHtml(code);
    let html = '', cursor = 0, match;
    compiled.regex.lastIndex = 0;
    while ((match = compiled.regex.exec(code))) {
      if (!match[0].length) { compiled.regex.lastIndex++; continue; }
      let group = 0;
      for (let i = 1; i < match.length; i++) if (match[i] !== undefined) { group = i - 1; break; }
      const name = compiled.rules[group][0];
      html += escapeHtml(code.slice(cursor, match.index)) + `<span class="tok-${name}">${escapeHtml(match[0])}</span>`;
      cursor = match.index + match[0].length;
    }
    return html + escapeHtml(code.slice(cursor));
  }

  // '전체 시각화 스크립트'처럼 구간마다 언어가 다른 텍스트: ①② qlik, ③ json, ④ javascript
  function highlightMixed(code) {
    let language = 'qlik', section = [], html = '';
    const flush = () => { if (section.length) html += highlight(section.join('\n') + '\n', language); section = []; };
    for (const line of code.split('\n')) {
      const header = line.trimStart().startsWith('//');
      const next = !header ? null : line.includes('③') ? 'json' : line.includes('④') ? 'javascript' : (line.includes('①') || line.includes('②')) ? 'qlik' : null;
      if (next || (header && language === 'json')) {
        flush();
        html += `<span class="tok-comment">${escapeHtml(line)}</span>\n`;
        if (next) language = next;
        continue;
      }
      section.push(line);
    }
    flush();
    return html.replace(/\n$/, '');
  }

  // ── 마크다운 (제목·목록·굵게·코드·표·인용) ──────────────────────────────
  function inline(text) {
    return escapeHtml(text)
      .replace(/`([^`]+)`/g, '<code>$1</code>')
      .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
      .replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>')
      .replace(/&lt;br\s*\/?&gt;/gi, '<br>');
  }

  const isSeparator = cells => cells.length > 0 && cells.every(c => /^\s*:?-{3,}:?\s*$/.test(c));
  const cellsOf = line => line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(c => c.trim());

  function markdown(text) {
    const lines = String(text ?? '').replace(/\r\n/g, '\n').split('\n');
    let html = '', paragraph = [], list = null, i = 0;
    const flushParagraph = () => { if (paragraph.length) { html += `<p>${inline(paragraph.join(' '))}</p>`; paragraph = []; } };
    const flushList = () => { if (list) { html += `</${list}>`; list = null; } };
    while (i < lines.length) {
      const line = lines[i];
      const fence = line.trim().match(/^```\s*([\w#+-]*)/);
      if (fence) {
        flushParagraph(); flushList();
        const code = [];
        i++;
        while (i < lines.length && !lines[i].trim().startsWith('```')) code.push(lines[i++]);
        i++;
        html += `<pre class="md-code"><code>${highlight(code.join('\n'), fence[1] || 'qlik')}</code></pre>`;
        continue;
      }
      if (line.trim().startsWith('|') && i + 1 < lines.length && isSeparator(cellsOf(lines[i + 1]))) {
        flushParagraph(); flushList();
        const head = cellsOf(line), align = cellsOf(lines[i + 1]).map(c => c.endsWith(':') ? (c.startsWith(':') ? 'center' : 'right') : 'left');
        html += '<div class="md-table"><table><thead><tr>' + head.map((c, k) => `<th style="text-align:${align[k] || 'left'}">${inline(c)}</th>`).join('') + '</tr></thead><tbody>';
        i += 2;
        while (i < lines.length && lines[i].trim().startsWith('|')) {
          html += '<tr>' + cellsOf(lines[i]).map((c, k) => `<td style="text-align:${align[k] || 'left'}">${inline(c)}</td>`).join('') + '</tr>';
          i++;
        }
        html += '</tbody></table></div>';
        continue;
      }
      if (!line.trim()) { flushParagraph(); flushList(); i++; continue; }
      const heading = line.match(/^(#{1,6})\s+(.*)$/);
      if (heading) { flushParagraph(); flushList(); const level = Math.min(heading[1].length + 2, 6); html += `<h${level}>${inline(heading[2])}</h${level}>`; i++; continue; }
      const bullet = line.match(/^\s*[-*+]\s+(.*)$/), ordered = line.match(/^\s*\d+[.)]\s+(.*)$/);
      if (bullet || ordered) {
        flushParagraph();
        const tag = ordered ? 'ol' : 'ul';
        if (list !== tag) { flushList(); html += `<${tag}>`; list = tag; }
        html += `<li>${inline((bullet || ordered)[1])}</li>`;
        i++; continue;
      }
      if (line.trim().startsWith('> ')) { flushParagraph(); flushList(); html += `<blockquote>${inline(line.trim().slice(2))}</blockquote>`; i++; continue; }
      flushList();
      paragraph.push(line.trim());
      i++;
    }
    flushParagraph(); flushList();
    return html;
  }

  // ── 줄 단위 비교 (LCS) ────────────────────────────────────────────────────
  function diffLines(before, after) {
    const a = String(before ?? '').replace(/\r\n/g, '\n').split('\n');
    const b = String(after ?? '').replace(/\r\n/g, '\n').split('\n');
    if (a.length * b.length > 4_000_000) return null; // 너무 크면 비교 생략
    const n = a.length, m = b.length;
    const dp = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
    for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--)
      dp[i][j] = a[i].trim() === b[j].trim() ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    const out = [];
    let i = 0, j = 0;
    while (i < n && j < m) {
      if (a[i].trim() === b[j].trim()) { out.push({ type: 'same', text: b[j] }); i++; j++; }
      else if (dp[i + 1][j] >= dp[i][j + 1]) out.push({ type: 'del', text: a[i++] });
      else out.push({ type: 'add', text: b[j++] });
    }
    while (i < n) out.push({ type: 'del', text: a[i++] });
    while (j < m) out.push({ type: 'add', text: b[j++] });
    return out;
  }

  global.QlikText = { escapeHtml, highlight, highlightMixed, markdown, diffLines };
})(window);
