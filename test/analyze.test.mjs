import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openDb, reposWithoutAnalysis, updateRepoAnalysis, incrementAnalyzeAttempts, upsertRepo, addSnapshot } from '../src/db.mjs';

function memDb() {
  return openDb(':memory:');
}

test('migrate: 新列存在且幂等', () => {
  const db = memDb();
  const cols = db.prepare('PRAGMA table_info(repos)').all().map((c) => c.name);
  assert.ok(cols.includes('summary_zh'));
  assert.ok(cols.includes('scene'));
  assert.ok(cols.includes('value_summary'));
  assert.ok(cols.includes('audience'));
  assert.ok(cols.includes('analyzed_at'));
  assert.ok(cols.includes('analyze_attempts'));
  db.close();
});

test('migrate: 对已有表加列不报错', async () => {
  const db = memDb();
  // 手动创建一个没有新列的 repos 表（模拟旧数据库）
  db.exec('DROP TABLE repos');
  db.exec(`CREATE TABLE repos (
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
  )`);
  // 重新跑 migrate
  const { migrate } = await import('../src/db.mjs');
  migrate(db);
  const cols = db.prepare('PRAGMA table_info(repos)').all().map((c) => c.name);
  assert.ok(cols.includes('summary_zh'));
  assert.ok(cols.includes('analyzed_at'));
  db.close();
});

test('updateRepoAnalysis: 写入分析结果', () => {
  const db = memDb();
  const repo = upsertRepo(db, { fullName: 'a/b', description: 'test' }, 'new');
  updateRepoAnalysis(db, repo.id, {
    summaryZh: '中文摘要',
    scene: '使用场景',
    valueSummary: '核心价值',
    audience: '目标用户',
  });
  const row = db.prepare('SELECT * FROM repos WHERE id = ?').get(repo.id);
  assert.equal(row.summary_zh, '中文摘要');
  assert.equal(row.scene, '使用场景');
  assert.equal(row.value_summary, '核心价值');
  assert.equal(row.audience, '目标用户');
  assert.ok(row.analyzed_at);
  assert.equal(row.analyze_attempts, 0);
  db.close();
});

test('incrementAnalyzeAttempts: 失败计数递增', () => {
  const db = memDb();
  const repo = upsertRepo(db, { fullName: 'a/b' }, 'new');
  incrementAnalyzeAttempts(db, repo.id);
  incrementAnalyzeAttempts(db, repo.id);
  const row = db.prepare('SELECT analyze_attempts FROM repos WHERE id = ?').get(repo.id);
  assert.equal(row.analyze_attempts, 2);
  db.close();
});

test('reposWithoutAnalysis: 返回未分析且未超次数的 repo', () => {
  const db = memDb();
  const r1 = upsertRepo(db, { fullName: 'a/high' }, 'new');
  const r2 = upsertRepo(db, { fullName: 'a/low' }, 'new');
  const r3 = upsertRepo(db, { fullName: 'a/analyzed' }, 'new');
  const r4 = upsertRepo(db, { fullName: 'a/failed' }, 'new');

  addSnapshot(db, r1.id, 1000, 50);
  addSnapshot(db, r2.id, 100, 10);
  addSnapshot(db, r3.id, 500, 20);

  // r3 已分析
  updateRepoAnalysis(db, r3.id, { summaryZh: 'done', scene: '', valueSummary: '', audience: '' });
  // r4 失败 3 次
  incrementAnalyzeAttempts(db, r4.id);
  incrementAnalyzeAttempts(db, r4.id);
  incrementAnalyzeAttempts(db, r4.id);

  const pending = reposWithoutAnalysis(db, 10);
  assert.equal(pending.length, 2);
  // stars 高的排前面
  assert.equal(pending[0].full_name, 'a/high');
  assert.equal(pending[1].full_name, 'a/low');
  db.close();
});

test('reposWithoutAnalysis: 无快照的 repo 也能查出（stars=0）', () => {
  const db = memDb();
  upsertRepo(db, { fullName: 'a/nosnap' }, 'new');
  const pending = reposWithoutAnalysis(db, 10);
  assert.equal(pending.length, 1);
  assert.equal(pending[0].latest_stars, 0);
  db.close();
});
