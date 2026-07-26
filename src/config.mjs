import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function loadDotEnv(file) {
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch {
    return {};
  }
  const out = {};
  for (const line of text.split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (!m || line.trim().startsWith('#')) continue;
    out[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
  return out;
}

const env = { ...loadDotEnv(path.join(root, '.env')), ...process.env };

export const config = {
  root,
  port: Number(env.PORT ?? 3456),
  githubToken: env.GITHUB_TOKEN ?? '',
  dbPath: env.DB_PATH ?? path.join(root, 'data', 'hotspot.db'),
  publicDir: path.join(root, 'public'),
  intervals: {
    discoverMs: Number(env.DISCOVER_INTERVAL_MS ?? 6 * 3600e3),
    snapshotMs: Number(env.SNAPSHOT_INTERVAL_MS ?? 3600e3),
    hnMs: Number(env.HN_INTERVAL_MS ?? 1800e3),
  },
  snapshotMaxPerRun: Number(env.SNAPSHOT_MAX_PER_RUN ?? 200),
  snapshotDelayMs: Number(env.SNAPSHOT_DELAY_MS ?? 120),
  llm: {
    provider: env.LLM_PROVIDER ?? 'kimi',
    apiKey: env.LLM_API_KEY ?? '',
    model: env.LLM_MODEL ?? '',
    baseUrl: env.LLM_BASE_URL ?? '',
  },
  analyzeIntervalMs: Number(env.ANALYZE_INTERVAL_MS ?? 2 * 3600e3),
  analyzeMaxPerRun: Number(env.ANALYZE_MAX_PER_RUN ?? 20),
  news: {
    aggregatorPath: env.NEWS_AGGREGATOR_PATH ?? '',
    feedFile: env.NEWS_FEED_FILE ?? '',
    sources: env.NEWS_SOURCES ?? 'hackernews,github,wallstreetcn',
    intervalMs: Number(env.NEWS_INTERVAL_MS ?? 3600e3),
    limitPerSource: Number(env.NEWS_LIMIT_PER_SOURCE ?? 15),
  },
};

if (!config.githubToken) {
  console.warn('[config] GITHUB_TOKEN 未设置，按未认证限流运行（search 10 次/min，core 60 次/h）');
}
