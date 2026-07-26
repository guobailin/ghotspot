import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cleanOldNews, insertNewsItem, newsItems, openDb, upsertRepo } from '../src/db.mjs';
import { extractGitHubRepo } from '../src/collector/news.mjs';

function memDb() {
  return openDb(':memory:');
}

// ── extractGitHubRepo ──

test('extractGitHubRepo: 正常提取 owner/repo', () => {
  assert.equal(extractGitHubRepo('https://github.com/facebook/react'), 'facebook/react');
  assert.equal(extractGitHubRepo('https://github.com/facebook/react/'), 'facebook/react');
  assert.equal(extractGitHubRepo('https://github.com/facebook/react.git'), 'facebook/react');
  assert.equal(extractGitHubRepo('https://github.com/facebook/react?tab=readme'), 'facebook/react');
});

test('extractGitHubRepo: 黑名单过滤', () => {
  assert.equal(extractGitHubRepo('https://github.com/features/copilot'), null);
  assert.equal(extractGitHubRepo('https://github.com/trending/rust'), null);
  assert.equal(extractGitHubRepo('https://github.com/marketplace/actions'), null);
});

test('extractGitHubRepo: 非 GitHub URL 返回 null', () => {
  assert.equal(extractGitHubRepo('https://example.com/foo/bar'), null);
  assert.equal(extractGitHubRepo(''), null);
  assert.equal(extractGitHubRepo(null), null);
});

// ── news_items 表 ──

test('news_items 表在 migrate 后存在', () => {
  const db = memDb();
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(t => t.name);
  assert.ok(tables.includes('news_items'));
  db.close();
});

test('insertNewsItem: 插入和去重', () => {
  const db = memDb();
  const item = { source: 'Hacker News', title: 'Test', url: 'https://example.com/1' };
  assert.equal(insertNewsItem(db, item), true);
  // 同 source+url 不重复插入
  assert.equal(insertNewsItem(db, item), false);
  // 不同 URL 可以插入
  assert.equal(insertNewsItem(db, { ...item, url: 'https://example.com/2' }), true);
  db.close();
});

test('newsItems: 按时间降序返回', () => {
  const db = memDb();
  insertNewsItem(db, { source: 'HN', title: 'Old', url: 'https://a.com/1', fetchedAt: '2026-07-25T00:00:00Z' });
  insertNewsItem(db, { source: 'HN', title: 'New', url: 'https://a.com/2', fetchedAt: '2026-07-26T00:00:00Z' });
  const rows = newsItems(db);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].title, 'New');
  assert.equal(rows[1].title, 'Old');
  db.close();
});

test('newsItems: 按 source 过滤', () => {
  const db = memDb();
  insertNewsItem(db, { source: 'HN', title: 'A', url: 'https://a.com/1' });
  insertNewsItem(db, { source: 'GitHub', title: 'B', url: 'https://a.com/2' });
  const hn = newsItems(db, { source: 'HN' });
  assert.equal(hn.length, 1);
  assert.equal(hn[0].title, 'A');
  db.close();
});

test('newsItems: 关联 repo 信息', () => {
  const db = memDb();
  const repo = upsertRepo(db, { fullName: 'a/b', description: 'test' }, 'news');
  insertNewsItem(db, { source: 'HN', title: 'A', url: 'https://a.com/1', repoId: repo.id });
  const rows = newsItems(db);
  assert.equal(rows[0].repo_full_name, 'a/b');
  db.close();
});

test('cleanOldNews: 清理过期数据', () => {
  const db = memDb();
  insertNewsItem(db, { source: 'HN', title: 'Old', url: 'https://a.com/1', fetchedAt: '2026-07-01T00:00:00Z' });
  insertNewsItem(db, { source: 'HN', title: 'New', url: 'https://a.com/2', fetchedAt: new Date().toISOString() });
  const cleaned = cleanOldNews(db, 14);
  assert.equal(cleaned, 1);
  assert.equal(newsItems(db).length, 1);
  assert.equal(newsItems(db)[0].title, 'New');
  db.close();
});
