import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';

export function openDb(dbPath) {
  if (dbPath !== ':memory:') fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const db = new Database(dbPath);
  db.pragma('journal_mode = WAL');
  migrate(db);
  return db;
}

export function migrate(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS repos (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      full_name TEXT NOT NULL UNIQUE,
      url TEXT NOT NULL,
      description TEXT,
      language TEXT,
      topics TEXT NOT NULL DEFAULT '[]',
      gh_created_at TEXT,
      discovered_via TEXT NOT NULL DEFAULT '[]',
      hn_first_seen_at TEXT,
      added_at TEXT NOT NULL,
      last_fetched_at TEXT
    );
    CREATE TABLE IF NOT EXISTS star_snapshots (
      repo_id INTEGER NOT NULL REFERENCES repos(id),
      fetched_at TEXT NOT NULL,
      stars INTEGER NOT NULL,
      forks INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (repo_id, fetched_at)
    );
    CREATE INDEX IF NOT EXISTS idx_snapshots_repo ON star_snapshots(repo_id, fetched_at);
    CREATE TABLE IF NOT EXISTS hn_stories (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      repo_id INTEGER REFERENCES repos(id),
      hn_id TEXT NOT NULL UNIQUE,
      title TEXT,
      points INTEGER NOT NULL DEFAULT 0,
      posted_at TEXT,
      first_seen_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_hn_stories_repo ON hn_stories(repo_id);
    CREATE TABLE IF NOT EXISTS meta (
      key TEXT PRIMARY KEY,
      value TEXT
    );
  `);

  // 增量列迁移：PRAGMA 检测，对已有数据库安全加列
  const cols = db.prepare('PRAGMA table_info(repos)').all().map((c) => c.name);
  const addCol = (name, def) => {
    if (!cols.includes(name)) db.exec(`ALTER TABLE repos ADD COLUMN ${name} ${def}`);
  };
  addCol('summary_zh', 'TEXT');
  addCol('scene', 'TEXT');
  addCol('value_summary', 'TEXT');
  addCol('audience', 'TEXT');
  addCol('analyzed_at', 'TEXT');
  addCol('analyze_attempts', 'INTEGER DEFAULT 0');

  // news_items 表
  db.exec(`
    CREATE TABLE IF NOT EXISTS news_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      source TEXT NOT NULL,
      title TEXT NOT NULL,
      url TEXT NOT NULL,
      time_text TEXT,
      heat TEXT,
      summary TEXT,
      hn_url TEXT,
      repo_id INTEGER REFERENCES repos(id),
      fetched_at TEXT NOT NULL,
      UNIQUE(source, url)
    );
    CREATE INDEX IF NOT EXISTS idx_news_source ON news_items(source, fetched_at);
    CREATE INDEX IF NOT EXISTS idx_news_repo ON news_items(repo_id);
  `);

  // news_items 增量列
  const newsCols = db.prepare('PRAGMA table_info(news_items)').all().map((c) => c.name);
  if (!newsCols.includes('title_zh')) db.exec('ALTER TABLE news_items ADD COLUMN title_zh TEXT');
}

/**
 * Upsert a repo. full_name 一律小写（GitHub 大小写不敏感，避免 HN 链接与 API 返回
 * 大小写不一致造成重复行）。discovered_via 取并集，已有字段不被空值覆盖。
 */
export function upsertRepo(db, repo, source) {
  const now = new Date().toISOString();
  const fullName = repo.fullName.toLowerCase();
  const topics = JSON.stringify(repo.topics ?? []);
  const existing = db.prepare('SELECT * FROM repos WHERE full_name = ?').get(fullName);
  if (!existing) {
    db.prepare(`INSERT INTO repos (full_name, url, description, language, topics, gh_created_at, discovered_via, added_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(
      fullName,
      repo.url ?? `https://github.com/${fullName}`,
      repo.description ?? null,
      repo.language ?? null,
      topics,
      repo.ghCreatedAt ?? null,
      JSON.stringify(source ? [source] : []),
      now,
    );
  } else {
    const via = new Set(JSON.parse(existing.discovered_via));
    if (source) via.add(source);
    db.prepare(`UPDATE repos SET
        description = COALESCE(?, description),
        language = COALESCE(?, language),
        topics = ?,
        gh_created_at = COALESCE(gh_created_at, ?),
        discovered_via = ?
      WHERE id = ?`).run(
      repo.description ?? null,
      repo.language ?? null,
      repo.topics?.length ? topics : existing.topics,
      repo.ghCreatedAt ?? null,
      JSON.stringify([...via]),
      existing.id,
    );
  }
  return db.prepare('SELECT * FROM repos WHERE full_name = ?').get(fullName);
}

export function addSnapshot(db, repoId, stars, forks, at = new Date().toISOString()) {
  db.prepare(`INSERT INTO star_snapshots (repo_id, fetched_at, stars, forks) VALUES (?, ?, ?, ?)
    ON CONFLICT (repo_id, fetched_at) DO UPDATE SET stars = excluded.stars, forks = excluded.forks`)
    .run(repoId, at, stars, forks);
}

export function markFetched(db, repoId, at = new Date().toISOString()) {
  db.prepare('UPDATE repos SET last_fetched_at = ? WHERE id = ?').run(at, repoId);
}

export function upsertHnStory(db, { hnId, title, points, postedAt, repoId }) {
  const now = new Date().toISOString();
  db.prepare(`INSERT INTO hn_stories (hn_id, title, points, posted_at, first_seen_at, repo_id)
    VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT (hn_id) DO UPDATE SET points = excluded.points,
      repo_id = COALESCE(hn_stories.repo_id, excluded.repo_id)`)
    .run(String(hnId), title ?? null, points ?? 0, postedAt ?? null, now, repoId ?? null);
  if (repoId) {
    db.prepare('UPDATE repos SET hn_first_seen_at = COALESCE(hn_first_seen_at, ?) WHERE id = ?')
      .run(now, repoId);
  }
}

export function setMeta(db, key, value) {
  db.prepare(`INSERT INTO meta (key, value) VALUES (?, ?)
    ON CONFLICT (key) DO UPDATE SET value = excluded.value`).run(key, value);
}

export function getMeta(db, key) {
  return db.prepare('SELECT value FROM meta WHERE key = ?').get(key)?.value ?? null;
}

/** 写入 LLM 分析结果 */
export function updateRepoAnalysis(db, repoId, { summaryZh, scene, valueSummary, audience }) {
  db.prepare(`UPDATE repos SET
      summary_zh = ?, scene = ?, value_summary = ?, audience = ?,
      analyzed_at = ?, analyze_attempts = 0
    WHERE id = ?`).run(
    summaryZh ?? null,
    scene ?? null,
    valueSummary ?? null,
    audience ?? null,
    new Date().toISOString(),
    repoId,
  );
}

/** 分析失败计数 +1 */
export function incrementAnalyzeAttempts(db, repoId) {
  db.prepare('UPDATE repos SET analyze_attempts = analyze_attempts + 1 WHERE id = ?').run(repoId);
}

/** 查询待分析的 repo（按 stars 降序优先） */
export function reposWithoutAnalysis(db, limit = 20) {
  return db.prepare(`
    SELECT r.*, COALESCE(ss.stars, 0) AS latest_stars
    FROM repos r
    LEFT JOIN (
      SELECT repo_id, stars FROM star_snapshots
      WHERE (repo_id, fetched_at) IN (
        SELECT repo_id, MAX(fetched_at) FROM star_snapshots GROUP BY repo_id
      )
    ) ss ON ss.repo_id = r.id
    WHERE r.analyzed_at IS NULL AND r.analyze_attempts < 3
    ORDER BY latest_stars DESC
    LIMIT ?
  `).all(limit);
}

/** 插入新闻条目（去重） */
export function insertNewsItem(db, item) {
  const r = db.prepare(`INSERT INTO news_items
    (source, title, url, time_text, heat, summary, hn_url, repo_id, fetched_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (source, url) DO NOTHING`).run(
    item.source, item.title, item.url,
    item.timeText ?? null, item.heat ?? null, item.summary ?? null,
    item.hnUrl ?? null, item.repoId ?? null,
    item.fetchedAt ?? new Date().toISOString(),
  );
  return r.changes > 0;
}

/** 查询新闻（按时间降序，可按 source 过滤） */
export function newsItems(db, { source, limit = 50 } = {}) {
  let sql = `
    SELECT n.*, r.full_name AS repo_full_name, r.summary_zh AS repo_summary_zh,
           r.scene AS repo_scene, r.value_summary AS repo_value_summary, r.audience AS repo_audience
    FROM news_items n
    LEFT JOIN repos r ON r.id = n.repo_id
  `;
  const params = [];
  if (source) {
    sql += ' WHERE n.source = ?';
    params.push(source);
  }
  sql += ' ORDER BY n.fetched_at DESC LIMIT ?';
  params.push(limit);
  return db.prepare(sql).all(...params);
}

/** 清理过期新闻 */
export function cleanOldNews(db, maxAgeDays = 14) {
  const cutoff = new Date(Date.now() - maxAgeDays * 86400e3).toISOString();
  const r = db.prepare('DELETE FROM news_items WHERE fetched_at < ?').run(cutoff);
  return r.changes;
}

/** 查询未翻译的新闻标题（只查英文标题） */
export function newsWithoutTranslation(db, limit = 20) {
  return db.prepare(`
    SELECT id, title FROM news_items
    WHERE title_zh IS NULL
      AND title GLOB '*[a-zA-Z]*'
      AND title NOT GLOB '*[一-鿿]*'
    ORDER BY fetched_at DESC LIMIT ?
  `).all(limit);
}

/** 写入新闻中文标题 */
export function updateNewsTitleZh(db, id, titleZh) {
  db.prepare('UPDATE news_items SET title_zh = ? WHERE id = ?').run(titleZh, id);
}
