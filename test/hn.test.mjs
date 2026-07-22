import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fetchHnStories, parseGitHubRepo } from '../src/hn.mjs';

test('parseGitHubRepo 解析常规链接', () => {
  assert.deepEqual(parseGitHubRepo('https://github.com/owner/repo'), {
    owner: 'owner', repo: 'repo', fullName: 'owner/repo',
  });
  assert.equal(parseGitHubRepo('https://github.com/Owner/Repo')?.fullName, 'owner/repo');
  assert.equal(parseGitHubRepo('http://www.github.com/owner/repo/')?.fullName, 'owner/repo');
  assert.equal(parseGitHubRepo('github.com/owner/repo')?.fullName, 'owner/repo');
});

test('parseGitHubRepo 处理子路径、.git、查询参数、行尾标点', () => {
  assert.equal(parseGitHubRepo('https://github.com/owner/repo/tree/main/src')?.fullName, 'owner/repo');
  assert.equal(parseGitHubRepo('https://github.com/owner/repo.git')?.fullName, 'owner/repo');
  assert.equal(parseGitHubRepo('https://github.com/owner/repo?tab=readme#x')?.fullName, 'owner/repo');
  assert.equal(parseGitHubRepo('https://github.com/owner/repo.')?.fullName, 'owner/repo');
});

test('parseGitHubRepo 拒绝非 repo 链接', () => {
  assert.equal(parseGitHubRepo('https://github.com/topics/ai-agent'), null);
  assert.equal(parseGitHubRepo('https://github.com/trending'), null);
  assert.equal(parseGitHubRepo('https://gist.github.com/owner/abc123'), null);
  assert.equal(parseGitHubRepo('https://github.com/marketplace/actions/x'), null);
  assert.equal(parseGitHubRepo('https://owner.github.io/repo'), null);
  assert.equal(parseGitHubRepo('https://news.ycombinator.com/item?id=1'), null);
  assert.equal(parseGitHubRepo('https://github.com/owner'), null);
  assert.equal(parseGitHubRepo(null), null);
  assert.equal(parseGitHubRepo(''), null);
});

test('fetchHnStories 合并两个来源并按 objectID 去重', async () => {
  const calls = [];
  const fakeFetch = async (url) => {
    calls.push(url);
    const hits = url.includes('front_page')
      ? [{ objectID: '1', title: 'a', url: 'https://github.com/a/b', points: 10, created_at: '2026-01-01T00:00:00Z' }]
      : [
          { objectID: '1', title: 'a', url: 'https://github.com/a/b', points: 10, created_at: '2026-01-01T00:00:00Z' },
          { objectID: '2', title: 'c', url: 'https://github.com/c/d', points: 3, created_at: '2026-01-02T00:00:00Z' },
        ];
    return { ok: true, json: async () => ({ hits }) };
  };
  const stories = await fetchHnStories(fakeFetch);
  assert.equal(calls.length, 2);
  assert.equal(stories.length, 2);
  assert.deepEqual(stories.map((s) => s.hnId), ['1', '2']);
});

test('fetchHnStories 非 200 抛错', async () => {
  const fakeFetch = async () => ({ ok: false, status: 503 });
  await assert.rejects(() => fetchHnStories(fakeFetch), /503/);
});
