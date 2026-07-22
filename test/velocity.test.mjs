import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addSnapshot, openDb, upsertRepo } from '../src/db.mjs';
import {
  approxDailyDelta,
  buildRow,
  computeDelta,
  DAY_MS,
  hnBoard,
  newReposBoard,
  sparkline,
  trendingBoard,
} from '../src/velocity.mjs';
import { upsertHnStory } from '../src/db.mjs';

const NOW = Date.parse('2026-07-19T12:00:00.000Z');
const iso = (ms) => new Date(ms).toISOString();

function repoWithSnapshots(db, fullName, snapshots, extra = {}) {
  const repo = upsertRepo(db, { fullName, ...extra });
  for (const [ageMs, stars] of snapshots) addSnapshot(db, repo.id, stars, 0, iso(NOW - ageMs));
  return repo;
}

test('computeDelta 用窗口前最近快照算增量', () => {
  const db = openDb(':memory:');
  const repo = repoWithSnapshots(db, 'a/b', [
    [8 * DAY_MS, 100],
    [25 * 3600e3, 180],
    [23 * 3600e3, 190],
    [0, 200],
  ]);
  const d24 = computeDelta(db, repo.id, DAY_MS, NOW);
  assert.equal(d24.delta, 20); // 200 − 180（25h 前快照，而非 23h 前）
  const d7 = computeDelta(db, repo.id, 7 * DAY_MS, NOW);
  assert.equal(d7.delta, 100);
  db.close();
});

test('computeDelta 历史不足半个窗口返回 null', () => {
  const db = openDb(':memory:');
  const one = repoWithSnapshots(db, 'a/one', [[0, 50]]);
  assert.equal(computeDelta(db, one.id, DAY_MS, NOW), null);

  const fresh = repoWithSnapshots(db, 'a/fresh', [[2 * 3600e3, 40], [0, 50]]);
  assert.equal(computeDelta(db, fresh.id, DAY_MS, NOW), null); // 基准快照才 2h 老
  db.close();
});

test('approxDailyDelta = stars / 年龄天数', () => {
  const repo = { gh_created_at: iso(NOW - 10 * DAY_MS) };
  assert.equal(approxDailyDelta(repo, 1000, NOW), 100);
  assert.equal(approxDailyDelta({ gh_created_at: null }, 1000, NOW), null);
  assert.equal(approxDailyDelta(repo, 0, NOW), null);
});

test('buildRow 无历史时给出近似 24h 并标注 approx', () => {
  const db = openDb(':memory:');
  const repo = repoWithSnapshots(db, 'a/b', [[0, 900]], { ghCreatedAt: iso(NOW - 30 * DAY_MS) });
  const row = buildRow(db, repo, NOW);
  assert.equal(row.stars, 900);
  assert.equal(row.delta24h, 30);
  assert.equal(row.approx24h, true);
  assert.equal(row.delta7d, null);
  db.close();
});

test('sparkline 降采样到 ≤30 点且保留最新值', () => {
  const db = openDb(':memory:');
  const repo = upsertRepo(db, { fullName: 'a/b' });
  for (let i = 0; i < 100; i++) addSnapshot(db, repo.id, i * 10, 0, iso(NOW - (100 - i) * 3600e3));
  const spark = sparkline(db, repo.id);
  assert.ok(spark.length <= 31);
  assert.equal(spark.at(-1), 990);
  assert.deepEqual(sparkline(db, 999), []);
  db.close();
});

test('trendingBoard 按窗口增量排序，window=7d 用 delta7d', () => {
  const db = openDb(':memory:');
  repoWithSnapshots(db, 'a/slow', [[2 * DAY_MS, 0], [0, 100]], { ghCreatedAt: iso(NOW - 60 * DAY_MS) });
  repoWithSnapshots(db, 'a/fast', [[8 * DAY_MS, 0], [2 * DAY_MS, 500], [0, 550]], { ghCreatedAt: iso(NOW - 60 * DAY_MS) });

  const b24 = trendingBoard(db, { now: NOW });
  assert.equal(b24[0].fullName, 'a/slow'); // 24h 内 +100 vs +50
  const b7 = trendingBoard(db, { now: NOW, window: '7d' });
  assert.equal(b7[0].fullName, 'a/fast'); // 7d 内 +550 vs 无 7d 历史
  db.close();
});

test('newReposBoard 只含 30 天内创建且来源为 new 的 repo', () => {
  const db = openDb(':memory:');
  repoWithSnapshots(db, 'a/fresh', [[0, 10]], { ghCreatedAt: iso(NOW - 5 * DAY_MS) });
  const old = repoWithSnapshots(db, 'a/old', [[0, 10]], { ghCreatedAt: iso(NOW - 90 * DAY_MS) });
  db.prepare("UPDATE repos SET discovered_via = '[\"new\"]'").run();
  db.prepare("UPDATE repos SET discovered_via = '[\"hot\"]' WHERE id = ?").run(old.id);

  const rows = newReposBoard(db, { now: NOW });
  assert.deepEqual(rows.map((r) => r.fullName), ['a/fresh']);
  db.close();
});

test('hnBoard 只含有 hn_stories 的 repo 并带积分', () => {
  const db = openDb(':memory:');
  const linked = repoWithSnapshots(db, 'a/linked', [[0, 10]]);
  repoWithSnapshots(db, 'a/plain', [[0, 10]]);
  upsertHnStory(db, { hnId: '1', title: 't', points: 77, postedAt: null, repoId: linked.id });

  const rows = hnBoard(db, { now: NOW });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].fullName, 'a/linked');
  assert.equal(rows[0].hn.points, 77);
  db.close();
});
