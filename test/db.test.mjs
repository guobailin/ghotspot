import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  addSnapshot,
  getMeta,
  migrate,
  openDb,
  setMeta,
  upsertHnStory,
  upsertRepo,
} from '../src/db.mjs';

function memDb() {
  return openDb(':memory:');
}

test('migrate 幂等：重复执行不报错', () => {
  const db = memDb();
  migrate(db);
  migrate(db);
  db.close();
});

test('upsertRepo 插入后合并 discovered_via 并保留已有字段', () => {
  const db = memDb();
  const first = upsertRepo(db, { fullName: 'A/B', description: 'hello', ghCreatedAt: '2026-07-01T00:00:00Z' }, 'new');
  assert.equal(first.full_name, 'a/b'); // 一律小写
  assert.deepEqual(JSON.parse(first.discovered_via), ['new']);

  const second = upsertRepo(db, { fullName: 'a/b', language: 'Rust' }, 'ai-agent');
  assert.equal(second.description, 'hello'); // 不被空值覆盖
  assert.equal(second.language, 'Rust');
  assert.equal(second.gh_created_at, '2026-07-01T00:00:00Z');
  assert.deepEqual(JSON.parse(second.discovered_via).sort(), ['ai-agent', 'new']);

  assert.equal(db.prepare('SELECT COUNT(*) AS c FROM repos').get().c, 1);
  db.close();
});

test('upsertRepo 不传 topics 时保留已有 topics', () => {
  const db = memDb();
  upsertRepo(db, { fullName: 'a/b', topics: ['ai-agent'] }, 'ai-agent');
  const row = upsertRepo(db, { fullName: 'a/b', description: 'x' }, 'hn');
  assert.deepEqual(JSON.parse(row.topics), ['ai-agent']);
  db.close();
});

test('addSnapshot 同一时间戳冲突时更新而不是报错', () => {
  const db = memDb();
  const repo = upsertRepo(db, { fullName: 'a/b' });
  const at = '2026-07-19T10:00:00.000Z';
  addSnapshot(db, repo.id, 100, 5, at);
  addSnapshot(db, repo.id, 120, 6, at);
  const rows = db.prepare('SELECT * FROM star_snapshots').all();
  assert.equal(rows.length, 1);
  assert.equal(rows[0].stars, 120);
  db.close();
});

test('upsertHnStory 更新积分、保留 repo 关联，hn_first_seen_at 只写一次', () => {
  const db = memDb();
  const repo = upsertRepo(db, { fullName: 'a/b' }, 'hn');
  upsertHnStory(db, { hnId: '1', title: 't', points: 10, postedAt: null, repoId: repo.id });
  const firstSeen = db.prepare('SELECT hn_first_seen_at FROM repos WHERE id = ?').get(repo.id).hn_first_seen_at;
  assert.ok(firstSeen);

  upsertHnStory(db, { hnId: '1', title: 't', points: 42, postedAt: null, repoId: repo.id });
  const story = db.prepare('SELECT * FROM hn_stories WHERE hn_id = ?').get('1');
  assert.equal(story.points, 42);
  assert.equal(story.repo_id, repo.id);
  assert.equal(
    db.prepare('SELECT hn_first_seen_at FROM repos WHERE id = ?').get(repo.id).hn_first_seen_at,
    firstSeen,
  );
  db.close();
});

test('meta 读写', () => {
  const db = memDb();
  assert.equal(getMeta(db, 'k'), null);
  setMeta(db, 'k', 'v1');
  setMeta(db, 'k', 'v2');
  assert.equal(getMeta(db, 'k'), 'v2');
  db.close();
});
