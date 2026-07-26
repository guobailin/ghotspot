export const DAY_MS = 86_400_000;

export function latestSnapshot(db, repoId) {
  return db.prepare(
    'SELECT * FROM star_snapshots WHERE repo_id = ? ORDER BY fetched_at DESC LIMIT 1',
  ).get(repoId);
}

/** 窗口起点之前最近的一条快照 */
export function snapshotNear(db, repoId, isoTime) {
  return db.prepare(
    'SELECT * FROM star_snapshots WHERE repo_id = ? AND fetched_at <= ? ORDER BY fetched_at DESC LIMIT 1',
  ).get(repoId, isoTime);
}

/**
 * 计算某窗口的真实 star 增量：当前 stars − 窗口前最近快照。
 * 基准快照年龄不足半个窗口时返回 null（避免把 2h 的增量当成 24h 增量）。
 */
export function computeDelta(db, repoId, windowMs, now = Date.now()) {
  const latest = latestSnapshot(db, repoId);
  if (!latest) return null;
  const base = snapshotNear(db, repoId, new Date(now - windowMs).toISOString());
  if (!base || base.fetched_at === latest.fetched_at) return null;
  if (now - Date.parse(base.fetched_at) < windowMs / 2) return null;
  return { delta: latest.stars - base.stars, from: base.fetched_at, to: latest.fetched_at };
}

/** 无历史快照时的近似：stars / 仓库年龄天数 → 平均每日增速 */
export function approxDailyDelta(repo, stars, now = Date.now()) {
  if (!repo.gh_created_at || !stars) return null;
  const ageDays = (now - Date.parse(repo.gh_created_at)) / DAY_MS;
  if (ageDays < 1) return null;
  return Math.round(stars / ageDays);
}

/** 各榜单共用的行装配：基础信息 + 最新 stars + 24h/7d 增量 + HN 信息 + sparkline */
export function buildRow(db, repo, now = Date.now()) {
  const latest = latestSnapshot(db, repo.id);
  const stars = latest?.stars ?? null;
  const d24 = computeDelta(db, repo.id, DAY_MS, now);
  const d7 = computeDelta(db, repo.id, 7 * DAY_MS, now);
  const hn = db.prepare(`
    SELECT MAX(points) AS points, MIN(first_seen_at) AS first_seen_at, COUNT(*) AS stories
    FROM hn_stories WHERE repo_id = ?`).get(repo.id);
  return {
    fullName: repo.full_name,
    url: repo.url,
    description: repo.description,
    language: repo.language,
    topics: JSON.parse(repo.topics || '[]'),
    createdAt: repo.gh_created_at,
    stars,
    forks: latest?.forks ?? null,
    starsAt: latest?.fetched_at ?? null,
    delta24h: d24?.delta ?? approxDailyDelta(repo, stars, now),
    delta7d: d7?.delta ?? null,
    approx24h: !d24 && approxDailyDelta(repo, stars, now) != null,
    hn: hn?.stories > 0 ? { points: hn.points, firstSeenAt: hn.first_seen_at, stories: hn.stories } : null,
    hnFirstSeenAt: repo.hn_first_seen_at,
    discoveredVia: JSON.parse(repo.discovered_via || '[]'),
    spark: sparkline(db, repo.id),
    summaryZh: repo.summary_zh ?? null,
    scene: repo.scene ?? null,
    valueSummary: repo.value_summary ?? null,
    audience: repo.audience ?? null,
    analyzedAt: repo.analyzed_at ?? null,
  };
}

/** 取全部快照降采样到 ≤ maxPoints 个点，供行内 sparkline 用 */
export function sparkline(db, repoId, maxPoints = 30) {
  const rows = db.prepare(
    'SELECT stars FROM star_snapshots WHERE repo_id = ? ORDER BY fetched_at',
  ).all(repoId);
  if (rows.length <= maxPoints) return rows.map((r) => r.stars);
  const step = rows.length / maxPoints;
  const out = [];
  for (let i = 0; i < maxPoints; i++) out.push(rows[Math.floor(i * step)].stars);
  out.push(rows[rows.length - 1].stars);
  return out;
}

function hasSource(source) {
  return `EXISTS (SELECT 1 FROM json_each(repos.discovered_via) WHERE value = '${source}')`;
}

export function trendingBoard(db, { limit = 50, window = '24h', now = Date.now() } = {}) {
  const key = window === '7d' ? 'delta7d' : 'delta24h';
  const repos = db.prepare('SELECT * FROM repos').all();
  return repos
    .map((r) => buildRow(db, r, now))
    .filter((row) => row.stars != null)
    .sort((a, b) => (b[key] ?? -1) - (a[key] ?? -1))
    .slice(0, limit);
}

export function newReposBoard(db, { limit = 50, now = Date.now() } = {}) {
  const cutoff = new Date(now - 30 * DAY_MS).toISOString();
  const repos = db.prepare(`
    SELECT * FROM repos
    WHERE ${hasSource('new')} AND gh_created_at >= ?
    ORDER BY gh_created_at DESC LIMIT ?`).all(cutoff, limit);
  return repos.map((r) => buildRow(db, r, now));
}

export function aiAgentBoard(db, { limit = 50, now = Date.now() } = {}) {
  const repos = db.prepare(`SELECT * FROM repos WHERE ${hasSource('ai-agent')} LIMIT ?`).all(limit * 3);
  return repos
    .map((r) => buildRow(db, r, now))
    .sort((a, b) => (b.stars ?? 0) - (a.stars ?? 0))
    .slice(0, limit);
}

export function hnBoard(db, { limit = 50, now = Date.now() } = {}) {
  const repos = db.prepare(`
    SELECT DISTINCT r.* FROM repos r
    JOIN hn_stories h ON h.repo_id = r.id
    ORDER BY r.hn_first_seen_at DESC LIMIT ?`).all(limit);
  return repos.map((r) => buildRow(db, r, now));
}

export function repoHistory(db, fullName) {
  const repo = db.prepare('SELECT * FROM repos WHERE full_name = ?').get(fullName.toLowerCase());
  if (!repo) return null;
  const snapshots = db.prepare(
    'SELECT fetched_at AS t, stars, forks FROM star_snapshots WHERE repo_id = ? ORDER BY fetched_at',
  ).all(repo.id);
  return { repo: buildRow(db, repo), snapshots };
}
