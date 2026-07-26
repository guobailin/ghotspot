const state = { tab: 'trending', window: '24h' };

const API = {
  trending: () => `/api/trending?window=${state.window}`,
  new: () => '/api/new',
  'ai-agent': () => '/api/ai-agent',
  hn: () => '/api/hn',
  news: () => '/api/news',
};

function fmt(n) {
  if (n == null) return '—';
  if (n >= 1e6) return `${(n / 1e6).toFixed(1)}m`;
  if (n >= 1e3) return `${(n / 1e3).toFixed(1)}k`;
  return String(n);
}

function fmtDelta(n, approx) {
  if (n == null) return '<span class="delta-null">—</span>';
  return `<span class="delta-pos">+${fmt(n)}${approx ? '≈' : ''}</span>`;
}

function fmtTime(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}

function badges(row) {
  const out = [];
  if (row.discoveredVia.includes('new')) out.push('<span class="badge new">new</span>');
  if (row.discoveredVia.includes('ai-agent')) out.push('<span class="badge">agent</span>');
  if (row.hn) out.push(`<span class="badge hn">HN ${fmt(row.hn.points)}</span>`);
  return out.length ? `<span class="badges">${out.join('')}</span>` : '';
}

function metaLine(row) {
  const parts = [`${fmt(row.stars)} stars`];
  if (row.language) parts.push(esc(row.language));
  if (row.delta24h != null) parts.push(`+${fmt(row.delta24h)}${row.approx24h ? '≈' : ''}/24h`);
  if (row.delta7d != null) parts.push(`+${fmt(row.delta7d)}/7d`);
  if (row.hn) parts.push(`HN ${fmt(row.hn.points)}pts`);
  return parts.join(' · ');
}

function analysisBlock(row) {
  if (!row.scene && !row.valueSummary && !row.audience) return '';
  const items = [];
  if (row.scene) items.push(`<div class="a-item"><span class="a-tag">🎯</span>${esc(row.scene)}</div>`);
  if (row.valueSummary) items.push(`<div class="a-item"><span class="a-tag">💎</span>${esc(row.valueSummary)}</div>`);
  if (row.audience) items.push(`<div class="a-item"><span class="a-tag">👤</span>${esc(row.audience)}</div>`);
  return `<div class="a-block">${items.join('')}</div>`;
}

function newsHtml(item, i) {
  const meta = [];
  if (item.time_text) meta.push(item.time_text);
  if (item.heat) meta.push(item.heat);
  const links = [];
  if (item.hn_url) links.push(`<a href="${esc(item.hn_url)}" target="_blank" rel="noopener">Discussion</a>`);
  links.push(`<a href="${esc(item.url)}" target="_blank" rel="noopener">Link</a>`);
  let repoSection = '';
  if (item.repo_full_name) {
    const repoMeta = [];
    if (item.repo_summary_zh) repoMeta.push(esc(item.repo_summary_zh));
    repoSection = `<div class="news-repo">
      <a href="https://github.com/${esc(item.repo_full_name)}" target="_blank" rel="noopener">${esc(item.repo_full_name)}</a>
      ${repoMeta.length ? `<span class="news-repo-desc">${repoMeta.join('')}</span>` : ''}
    </div>`;
  }
  return `<div class="repo news-item">
    <div class="repo-head">
      <span class="rank">${i + 1}.</span>
      <span class="news-title">${esc(item.title)}</span>
    </div>
    ${item.summary ? `<div class="repo-desc">${esc(item.summary)}</div>` : ''}
    <div class="repo-meta">${[...meta, ...links].join(' · ')}</div>
    ${repoSection}
  </div>`;
}

/** 按 source 分组渲染新闻 */
function newsGroupedHtml(rows) {
  const groups = new Map();
  for (const r of rows) {
    const s = r.source || 'unknown';
    if (!groups.has(s)) groups.set(s, []);
    groups.get(s).push(r);
  }
  const parts = [];
  for (const [source, items] of groups) {
    parts.push(`<div class="news-group">
      <div class="news-group-header">${esc(source)} <span class="news-group-count">${items.length}</span></div>
      ${items.map((item, i) => newsHtml(item, i)).join('')}
    </div>`);
  }
  return parts.join('');
}

function rowHtml(row, i) {
  const desc = row.summaryZh ?? row.description ?? '';
  return `<div class="repo" data-name="${esc(row.fullName)}">
    <div class="repo-head">
      <span class="rank">${i + 1}.</span>
      <a class="repo-link" href="${esc(row.url)}" target="_blank" rel="noopener">${esc(row.fullName)}</a>
      ${badges(row)}
      <span class="deltas">${fmtDelta(row.delta24h, row.approx24h)} ${row.delta7d != null ? fmtDelta(row.delta7d, false) : ''}</span>
    </div>
    <div class="repo-desc">${esc(desc)}</div>
    <div class="repo-meta">${metaLine(row)}</div>
    ${analysisBlock(row)}
  </div>`;
}

async function loadBoard() {
  const container = document.getElementById('rows');
  container.innerHTML = '';
  document.getElementById('empty').hidden = true;
  const res = await fetch(API[state.tab]());
  const { rows } = await res.json();
  if (!rows.length) {
    document.getElementById('empty').hidden = false;
    return;
  }
  if (state.tab === 'news') {
    container.innerHTML = newsGroupedHtml(rows);
    return;
  }
  container.innerHTML = rows.map(rowHtml).join('');
  // 点击 repo 块展开详情
  container.querySelectorAll('.repo').forEach((el) => {
    el.addEventListener('click', (e) => {
      if (e.target.closest('a')) return;
      toggleDetail(el);
    });
  });
}

async function loadMeta() {
  const res = await fetch('/api/meta');
  const m = await res.json();
  document.getElementById('stat-repos').textContent = fmt(m.repoCount);
  document.getElementById('stat-discover').textContent = fmtTime(m.lastDiscoverAt);
  document.getElementById('stat-snapshot').textContent = fmtTime(m.lastSnapshotAt);
  document.getElementById('stat-hn').textContent = fmtTime(m.lastHnAt);
  document.getElementById('stat-analyze').textContent = fmtTime(m.lastAnalyzeAt);
  document.getElementById('stat-news').textContent = fmtTime(m.lastNewsAt);
}

async function toggleDetail(el) {
  const next = el.nextElementSibling;
  if (next?.classList.contains('detail-panel')) {
    next.remove();
    return;
  }
  document.querySelectorAll('.detail-panel').forEach((d) => d.remove());

  const fullName = el.dataset.name;
  const res = await fetch(`/api/repo/${fullName}/history`);
  if (!res.ok) return;
  const data = await res.json();

  const panel = document.createElement('div');
  panel.className = 'detail-panel';
  const snaps = data.snapshots;
  if (snaps.length >= 2) {
    const first = snaps[0], last = snaps[snaps.length - 1];
    const totalGain = last.stars - first.stars;
    const days = Math.max(1, Math.round((Date.parse(last.t) - Date.parse(first.t)) / 864e5));
    panel.innerHTML = `<div class="detail-stats">
      <span>追踪 ${snaps.length} 次快照 · ${days} 天</span>
      <span>总增长 <span class="delta-pos">+${fmt(totalGain)}</span></span>
      <span>最新 <strong>${fmt(last.stars)}</strong> stars (${fmtTime(last.t)})</span>
    </div>`;
  } else {
    panel.innerHTML = '<p class="delta-null">快照还太少，跑满一天后这里会显示统计</p>';
  }
  el.after(panel);
}

/* 主题切换 */
function initTheme() {
  const saved = localStorage.getItem('gh-hotspot-theme');
  if (saved) document.documentElement.dataset.theme = saved;
  else document.documentElement.dataset.theme = 'light';
  syncToggleIcon();
}

function syncToggleIcon() {
  document.getElementById('theme-toggle').textContent =
    document.documentElement.dataset.theme === 'light' ? '☀' : '☾';
}

document.getElementById('refresh-btn').addEventListener('click', async () => {
  const btn = document.getElementById('refresh-btn');
  btn.classList.remove('spinning');
  void btn.offsetWidth;
  btn.classList.add('spinning');
  await Promise.all([loadBoard(), loadMeta()]);
});

document.getElementById('theme-toggle').addEventListener('click', () => {
  const next = document.documentElement.dataset.theme === 'light' ? 'dark' : 'light';
  document.documentElement.dataset.theme = next;
  localStorage.setItem('gh-hotspot-theme', next);
  syncToggleIcon();
});

document.querySelectorAll('.tabs button').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.tabs button').forEach((b) => b.classList.toggle('active', b === btn));
    state.tab = btn.dataset.tab;
    document.getElementById('window-toggle').style.display = state.tab === 'trending' ? '' : 'none';
    loadBoard();
  });
});

document.querySelectorAll('.window-toggle button').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.window-toggle button').forEach((b) => b.classList.toggle('active', b === btn));
    state.window = btn.dataset.window;
    loadBoard();
  });
});

initTheme();
loadBoard();
loadMeta();
setInterval(loadMeta, 60_000);
