export class RateLimitError extends Error {
  constructor(resetAt) {
    super(`GitHub rate limit exceeded, resets at ${resetAt}`);
    this.name = 'RateLimitError';
    this.resetAt = resetAt;
  }
}

export function buildNewReposQuery(dateStr) {
  return `created:>=${dateStr} stars:>20`;
}

export function buildTopicQuery(topic) {
  return `topic:${topic} stars:>10`;
}

export function buildHotQuery(dateStr) {
  return `pushed:>=${dateStr} stars:>1000`;
}

const defaultSleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * GitHub REST 客户端。限流处理：
 * - 403/429 且 x-ratelimit-remaining=0 → 等到 x-ratelimit-reset 后重试
 * - 429 或带 retry-after → 按 retry-after 等待
 * - 等待超过 70s 直接抛 RateLimitError，让调度器下一轮再试
 */
export function createGitHubClient({ token, fetchImpl = fetch, maxRetries = 2, sleep = defaultSleep } = {}) {
  const headers = {
    accept: 'application/vnd.github+json',
    'user-agent': 'github-hotspot',
    'x-github-api-version': '2022-11-28',
  };
  if (token) headers.authorization = `Bearer ${token}`;

  async function api(path) {
    for (let attempt = 0; ; attempt++) {
      const res = await fetchImpl(`https://api.github.com${path}`, { headers });
      if (res.ok) return res.json();
      if ((res.status === 403 || res.status === 429) && attempt < maxRetries) {
        const remaining = res.headers.get('x-ratelimit-remaining');
        const reset = Number(res.headers.get('x-ratelimit-reset') ?? 0);
        const retryAfter = Number(res.headers.get('retry-after') ?? 0);
        let waitMs;
        if (remaining === '0' && reset) {
          waitMs = Math.max(reset * 1000 - Date.now(), 0) + 1000;
        } else if (retryAfter) {
          waitMs = retryAfter * 1000 + 500;
        } else {
          waitMs = 2000 * (attempt + 1);
        }
        if (waitMs > 70_000) {
          throw new RateLimitError(reset ? new Date(reset * 1000).toISOString() : 'unknown');
        }
        await sleep(waitMs);
        continue;
      }
      const body = await res.text().catch(() => '');
      const err = new Error(`GitHub API ${path} failed: ${res.status} ${body.slice(0, 200)}`);
      err.status = res.status;
      throw err;
    }
  }

  return {
    searchRepos: (q, perPage = 50) =>
      api(`/search/repositories?q=${encodeURIComponent(q)}&sort=stars&order=desc&per_page=${perPage}`),
    getRepo: (fullName) => api(`/repos/${fullName}`),
  };
}
