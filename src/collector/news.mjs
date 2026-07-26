import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { cleanOldNews, insertNewsItem, setMeta, upsertRepo } from '../db.mjs';

const execFileAsync = promisify(execFile);

/** GitHub owner 黑名单：这些不是 repo 页面 */
const GITHUB_BLACKLIST = new Set([
  'features', 'trending', 'marketplace', 'pricing', 'explore',
  'topics', 'orgs', 'search', 'settings', 'notifications', 'site',
  'about', 'blog', 'docs', 'support', 'contact', 'security',
  'premium', 'enterprise', 'team', 'collections', 'events',
]);

/** 从 URL 提取 GitHub repo full_name，非 repo 页面返回 null */
export function extractGitHubRepo(url) {
  if (!url) return null;
  const m = url.match(/github\.com\/([^/]+\/[^/?#\s]+)/);
  if (!m) return null;
  const fullName = m[1].replace(/\.git$/, '').replace(/\/$/, '').toLowerCase();
  const [owner] = fullName.split('/');
  if (GITHUB_BLACKLIST.has(owner)) return null;
  // owner/repo 两段都要有内容
  if (!owner || !fullName.split('/')[1]) return null;
  return fullName;
}

/** 从 Python 脚本异步获取新闻 */
async function fetchViaPython(aggregatorPath, sources, limit) {
  const scriptDir = path.dirname(aggregatorPath);
  const { stdout } = await execFileAsync('python3', [
    aggregatorPath,
    '--source', sources,
    '--limit', String(limit),
    '--no-save',
  ], {
    timeout: 120_000,
    cwd: scriptDir,
    maxBuffer: 10 * 1024 * 1024,
  });
  return JSON.parse(stdout);
}

/** 从 JSON 文件读取新闻 */
function fetchViaFile(feedFile) {
  const stat = fs.statSync(feedFile);
  // 文件超过 2 小时视为过期
  if (Date.now() - stat.mtimeMs > 2 * 3600e3) return null;
  return JSON.parse(fs.readFileSync(feedFile, 'utf8'));
}

/**
 * 新闻采集任务：双模式接入（JSON 文件优先 → Python 异步 exec 兜底 → skip）
 */
export async function runNews(db, gh, config) {
  const { aggregatorPath, feedFile, sources, limitPerSource } = config.news;

  // TTL 清理
  const cleaned = cleanOldNews(db, 14);

  let items = null;

  // 模式 1：JSON 文件
  if (feedFile) {
    try {
      items = fetchViaFile(feedFile);
    } catch { /* fall through */ }
  }

  // 模式 2：默认 data/news-feed.json
  if (!items) {
    const defaultFeed = path.join(config.root, 'data', 'news-feed.json');
    try {
      items = fetchViaFile(defaultFeed);
    } catch { /* fall through */ }
  }

  // 模式 3：Python 脚本
  if (!items && aggregatorPath && fs.existsSync(aggregatorPath)) {
    try {
      items = await fetchViaPython(aggregatorPath, sources, limitPerSource);
      // 写入缓存文件供下次使用
      const cachePath = path.join(config.root, 'data', 'news-feed.json');
      fs.mkdirSync(path.dirname(cachePath), { recursive: true });
      fs.writeFileSync(cachePath, JSON.stringify(items));
    } catch (err) {
      return { skipped: true, reason: `python exec failed: ${err.message}`, cleaned };
    }
  }

  if (!items || !Array.isArray(items) || !items.length) {
    return { skipped: true, reason: 'no news source available', cleaned };
  }

  let ingested = 0;
  for (const item of items) {
    // 提取 GitHub repo 关联
    let repoId = null;
    const ghRepo = extractGitHubRepo(item.url) ?? extractGitHubRepo(item.github);
    if (ghRepo) {
      const repo = upsertRepo(db, { fullName: ghRepo }, 'news');
      repoId = repo.id;
    }

    const inserted = insertNewsItem(db, {
      source: item.source ?? 'unknown',
      title: item.title ?? '',
      url: item.url ?? '',
      timeText: item.time ?? null,
      heat: item.heat ?? null,
      summary: item.summary ?? null,
      hnUrl: item.hn_url ?? null,
      repoId,
    });
    if (inserted) ingested++;
  }

  setMeta(db, 'last_news_at', new Date().toISOString());
  return { ingested, total: items.length, cleaned };
}
