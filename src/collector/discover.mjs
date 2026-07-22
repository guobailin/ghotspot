import { addSnapshot, setMeta, upsertRepo } from '../db.mjs';
import { buildHotQuery, buildNewReposQuery, buildTopicQuery } from '../github.mjs';

export const AI_AGENT_TOPICS = ['ai-agent', 'ai-agents', 'llm-agent', 'mcp-server'];

function daysAgoDate(n, now) {
  return new Date(now.getTime() - n * 86_400_000).toISOString().slice(0, 10);
}

/**
 * 发现源（每 6h）：30 天新 repo、AI Agent topic、活跃高热 repo。
 * 搜索结果自带 stargazers_count，顺手写一条免费快照。
 */
export async function runDiscover(db, gh, { now = new Date(), perPage = 50 } = {}) {
  let count = 0;
  const ingest = (items, source) => {
    for (const it of items ?? []) {
      const row = upsertRepo(db, {
        fullName: it.full_name,
        url: it.html_url,
        description: it.description,
        language: it.language,
        topics: it.topics ?? [],
        ghCreatedAt: it.created_at ?? null,
      }, source);
      if (typeof it.stargazers_count === 'number') {
        addSnapshot(db, row.id, it.stargazers_count, it.forks_count ?? 0);
      }
      count++;
    }
  };

  const newRepos = await gh.searchRepos(buildNewReposQuery(daysAgoDate(30, now)), perPage);
  ingest(newRepos.items, 'new');

  for (const topic of AI_AGENT_TOPICS) {
    const res = await gh.searchRepos(buildTopicQuery(topic), 30);
    ingest(res.items, 'ai-agent');
  }

  const hot = await gh.searchRepos(buildHotQuery(daysAgoDate(7, now)), perPage);
  ingest(hot.items, 'hot');

  setMeta(db, 'last_discover_at', now.toISOString());
  return { ingested: count };
}
