const state = { tab: 'trending', window: '24h', chart: null };

const API = {
  trending: () => `/api/trending?window=${state.window}`,
  new: () => '/api/new',
  'ai-agent': () => '/api/ai-agent',
  hn: () => '/api/hn',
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

function sparkSvg(points) {
  if (!points || points.length < 2) return '';
  const w = 96;
  const h = 28;
  const min = Math.min(...points);
  const max = Math.max(...points);
  const span = max - min || 1;
  const step = w / (points.length - 1);
  const d = points.map((p, i) =>
    `${i === 0 ? 'M' : 'L'}${(i * step).toFixed(1)},${(h - 3 - ((p - min) / span) * (h - 6)).toFixed(1)}`).join('');
  return `<svg class="spark" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
    <path d="${d}" fill="none" stroke="var(--accent)" stroke-width="1.5" stroke-linecap="round"/></svg>`;
}

function badges(row) {
  const out = [];
  if (row.discoveredVia.includes('new')) out.push('<span class="badge new">new</span>');
  if (row.discoveredVia.includes('ai-agent')) out.push('<span class="badge">agent</span>');
  if (row.hn) out.push(`<span class="badge hn">HN ${fmt(row.hn.points)}</span>`);
  return out.length ? `<span class="badges">${out.join('')}</span>` : '';
}

function sublineHtml(row) {
  const parts = [`${fmt(row.stars)} stars`];
  if (row.language) parts.push(esc(row.language));
  if (row.delta24h != null) parts.push(`+${fmt(row.delta24h)}${row.approx24h ? '≈' : ''} / 24h`);
  if (row.delta7d != null) parts.push(`+${fmt(row.delta7d)} / 7d`);
  if (row.hn) parts.push(`HN ${fmt(row.hn.points)} pts`);
  const meta = parts.join(' · ');
  // 有分析字段时在 subline 追加展示
  const extras = [];
  if (row.scene) extras.push(`🎯 ${esc(row.scene)}`);
  if (row.valueSummary) extras.push(`💎 ${esc(row.valueSummary)}`);
  if (row.audience) extras.push(`👤 ${esc(row.audience)}`);
  if (!extras.length) return meta;
  return `${meta}<br><span class="analysis-inline">${extras.join(' · ')}</span>`;
}

function analysisHtml(row) {
  if (!row.scene && !row.valueSummary && !row.audience) return '';
  const items = [];
  if (row.scene) items.push(`<div class="analysis-item"><span class="analysis-label">🎯 场景</span>${esc(row.scene)}</div>`);
  if (row.valueSummary) items.push(`<div class="analysis-item"><span class="analysis-label">💎 价值</span>${esc(row.valueSummary)}</div>`);
  if (row.audience) items.push(`<div class="analysis-item"><span class="analysis-label">👤 适合</span>${esc(row.audience)}</div>`);
  return `<div class="analysis">${items.join('')}</div>`;
}

function rowHtml(row, i) {
  return `<tr class="repo-row" data-name="${esc(row.fullName)}">
    <td class="rank">${i + 1}.</td>
    <td class="repo-name"><a href="${esc(row.url)}" target="_blank" rel="noopener">${esc(row.fullName)}</a>${badges(row)}</td>
    <td class="desc"><span class="cell" title="${esc(row.description)}">${esc(row.summaryZh ?? row.description)}</span></td>
    <td class="num">${fmtDelta(row.delta24h, row.approx24h)}</td>
    <td class="num">${row.delta7d == null ? '<span class="delta-null">—</span>' : fmtDelta(row.delta7d, false)}</td>
    <td>${sparkSvg(row.spark)}</td>
  </tr>
  <tr class="subline" data-name="${esc(row.fullName)}">
    <td></td>
    <td colspan="5">${sublineHtml(row)}</td>
  </tr>`;
}

async function loadBoard() {
  const tbody = document.getElementById('rows');
  tbody.innerHTML = '';
  document.getElementById('empty').hidden = true;
  const res = await fetch(API[state.tab]());
  const { rows } = await res.json();
  if (!rows.length) {
    document.getElementById('empty').hidden = false;
    return;
  }
  tbody.innerHTML = rows.map(rowHtml).join('');
  // HN 式：主行 + subline 行成对出现，点击 subline 也展开详情
  tbody.querySelectorAll('tr.subline').forEach((tr) => {
    tr.addEventListener('click', () => {
      const main = tbody.querySelector(`tr.repo-row[data-name="${CSS.escape(tr.dataset.name)}"]`);
      if (main) toggleDetail(main);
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
}

function cssVar(name) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

async function toggleDetail(tr) {
  const next = tr.nextElementSibling;
  if (next?.classList.contains('detail-row')) {
    next.remove();
    if (state.chart) { state.chart.destroy(); state.chart = null; }
    return;
  }
  document.querySelectorAll('.detail-row').forEach((el) => el.remove());
  if (state.chart) { state.chart.destroy(); state.chart = null; }

  const fullName = tr.dataset.name;
  const res = await fetch(`/api/repo/${fullName}/history`);
  if (!res.ok) return;
  const data = await res.json();

  const detailTr = document.createElement('tr');
  detailTr.className = 'detail-row';
  const labels = data.snapshots.map((s) => fmtTime(s.t));
  const stars = data.snapshots.map((s) => s.stars);
  detailTr.innerHTML = `<td colspan="6" class="detail-cell">
    <div class="detail-chart"><canvas></canvas></div>
    ${data.snapshots.length < 2 ? '<p class="delta-null">快照还太少，跑满一天后这里会画出增速曲线</p>' : ''}
    ${analysisHtml(data.repo)}
  </td>`;
  tr.after(detailTr);

  if (data.snapshots.length >= 2) {
    const accent = cssVar('--accent') || '#ff6600';
    const faint = cssVar('--faint') || '#828282';
    const border = cssVar('--border') || '#d6d6c8';
    state.chart = new Chart(detailTr.querySelector('canvas'), {
      type: 'line',
      data: { labels, datasets: [{ data: stars, borderColor: accent, pointRadius: 2, pointBackgroundColor: accent, tension: 0.3, fill: true, backgroundColor: 'rgba(255,102,0,0.08)' }] },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: { legend: { display: false } },
        scales: {
          x: { ticks: { color: faint, maxTicksLimit: 8 }, grid: { color: border } },
          y: { ticks: { color: faint }, grid: { color: border } },
        },
      },
    });
  }
}

/* 主题切换：默认 light（HN 米色），localStorage 记忆 */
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

/* 刷新按钮：重新拉取当前 tab 数据 + meta，并转一下图标给反馈 */
document.getElementById('refresh-btn').addEventListener('click', async () => {
  const btn = document.getElementById('refresh-btn');
  btn.classList.remove('spinning');
  void btn.offsetWidth; // 重置动画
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

document.getElementById('rows').addEventListener('click', (e) => {
  if (e.target.closest('a')) return;
  const tr = e.target.closest('tr.repo-row');
  if (tr) toggleDetail(tr);
});

initTheme();
loadBoard();
loadMeta();
setInterval(loadMeta, 60_000);
