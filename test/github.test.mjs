import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  buildHotQuery,
  buildNewReposQuery,
  buildTopicQuery,
  createGitHubClient,
  RateLimitError,
} from '../src/github.mjs';

test('search query 构造', () => {
  assert.equal(buildNewReposQuery('2026-06-19'), 'created:>=2026-06-19 stars:>20');
  assert.equal(buildTopicQuery('ai-agent'), 'topic:ai-agent stars:>10');
  assert.equal(buildHotQuery('2026-07-12'), 'pushed:>=2026-07-12 stars:>1000');
});

function res(status, { headers = {}, body = {} } = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (k) => headers[k] ?? null },
    json: async () => body,
    text: async () => JSON.stringify(body),
  };
}

test('请求带 token 和 UA 头', async () => {
  let seen;
  const gh = createGitHubClient({
    token: 'tk',
    fetchImpl: async (url, opts) => { seen = { url, opts }; return res(200, { body: { items: [] } }); },
  });
  await gh.searchRepos('q');
  assert.equal(seen.opts.headers.authorization, 'Bearer tk');
  assert.ok(seen.opts.headers['user-agent']);
  assert.ok(seen.url.startsWith('https://api.github.com/search/repositories?q=q'));
});

test('限流 403 等 reset 后重试成功', async () => {
  let calls = 0;
  const reset = Math.floor(Date.now() / 1000) + 1;
  const gh = createGitHubClient({
    fetchImpl: async () => {
      calls++;
      return calls === 1
        ? res(403, { headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(reset) } })
        : res(200, { body: { full_name: 'a/b' } });
    },
    sleep: async () => {}, // 测试里不真等
  });
  const data = await gh.getRepo('a/b');
  assert.equal(data.full_name, 'a/b');
  assert.equal(calls, 2);
});

test('reset 太久直接抛 RateLimitError', async () => {
  const reset = Math.floor(Date.now() / 1000) + 3600;
  const gh = createGitHubClient({
    fetchImpl: async () => res(403, {
      headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(reset) },
    }),
    sleep: async () => {},
  });
  await assert.rejects(() => gh.getRepo('a/b'), (err) => err instanceof RateLimitError);
});

test('非限流错误直接抛出并带状态码', async () => {
  const gh = createGitHubClient({
    fetchImpl: async () => res(404, { body: { message: 'Not Found' } }),
  });
  await assert.rejects(() => gh.getRepo('a/b'), (err) => err.status === 404 && /404/.test(err.message));
});
