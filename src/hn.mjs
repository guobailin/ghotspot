/**
 * Hacker News 数据源（Algolia API）+ GitHub repo 链接解析。
 */

// github.com 下不是 repo 的保留路径
const RESERVED = new Set([
  'topics', 'topic', 'marketplace', 'features', 'pricing', 'about', 'login', 'signup',
  'join', 'settings', 'notifications', 'explore', 'trending', 'collections', 'events',
  'sponsors', 'security', 'apps', 'new', 'organizations', 'orgs', 'users', 'search',
  'issues', 'pulls', 'gists', 'gist', 'contact', 'readme', 'open-source', 'enterprise',
  'team', 'business', 'site', 'blog', 'docs', 'support', 'status', 'premium-support',
  'customer-stories', 'resources', 'partners', 'solutions', 'showcases',
]);

/**
 * 从 URL 中解析 GitHub repo。返回 { owner, repo, fullName } 或 null。
 * 处理：www 前缀、trailing slash、/tree//blob/ 子路径、.git 后缀、行尾标点、
 * gist/github.io 等非 repo 链接。fullName 一律小写。
 */
export function parseGitHubRepo(url) {
  if (!url || typeof url !== 'string') return null;
  const m = url.match(/(?:^|\/\/|\/)(?:www\.)?github\.com\/([A-Za-z0-9_-]+)\/([A-Za-z0-9_.-]+)/i);
  if (!m) return null;
  const owner = m[1].toLowerCase();
  const repo = m[2].replace(/\.git$/i, '').replace(/\.+$/, '').toLowerCase();
  if (!owner || !repo || repo === '.' || repo === '..') return null;
  if (RESERVED.has(owner) || RESERVED.has(repo)) return null;
  if (/\.\./.test(repo) || /\s/.test(owner) || /\s/.test(repo)) return null;
  return { owner, repo, fullName: `${owner}/${repo}` };
}

/**
 * 拉取 HN 首页 + 最新的 github.com story，按 objectID 去重。
 * 返回 [{ hnId, title, url, points, postedAt }]
 */
export async function fetchHnStories(fetchImpl = fetch) {
  const urls = [
    'https://hn.algolia.com/api/v1/search?tags=front_page',
    'https://hn.algolia.com/api/v1/search_by_date?query=github.com&tags=story&hitsPerPage=50',
  ];
  const stories = new Map();
  for (const u of urls) {
    const res = await fetchImpl(u);
    if (!res.ok) {
      const err = new Error(`HN API failed: ${res.status}`);
      err.status = res.status;
      throw err;
    }
    const data = await res.json();
    for (const hit of data.hits ?? []) {
      if (!hit.objectID || stories.has(hit.objectID)) continue;
      stories.set(hit.objectID, {
        hnId: String(hit.objectID),
        title: hit.title ?? null,
        url: hit.url ?? null,
        points: hit.points ?? 0,
        postedAt: hit.created_at ?? null,
      });
    }
  }
  return [...stories.values()];
}
