import { addSnapshot, markFetched, setMeta, upsertRepo } from '../db.mjs';
import { RateLimitError } from '../github.mjs';

const defaultSleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * 快照任务（每 1h）：为最久未刷新的 repo 重新拉取 stars/forks。
 * 404（删除/改名）也标记已抓取，避免每小时重试；限流则整轮提前结束。
 */
export async function runSnapshot(db, gh, { maxPerRun = 200, delayMs = 120, sleep = defaultSleep } = {}) {
  const cutoff = new Date(Date.now() - 3600e3).toISOString();
  const due = db.prepare(`
    SELECT id, full_name FROM repos
    WHERE last_fetched_at IS NULL OR last_fetched_at < ?
    ORDER BY last_fetched_at IS NOT NULL, last_fetched_at ASC
    LIMIT ?`).all(cutoff, maxPerRun);

  let ok = 0;
  let failed = 0;
  for (const row of due) {
    try {
      const it = await gh.getRepo(row.full_name);
      upsertRepo(db, {
        fullName: it.full_name,
        url: it.html_url,
        description: it.description,
        language: it.language,
        topics: it.topics ?? [],
        ghCreatedAt: it.created_at ?? null,
      });
      addSnapshot(db, row.id, it.stargazers_count ?? 0, it.forks_count ?? 0);
      ok++;
    } catch (err) {
      failed++;
      if (err instanceof RateLimitError) break;
    } finally {
      markFetched(db, row.id);
    }
    if (delayMs > 0) await sleep(delayMs);
  }

  setMeta(db, 'last_snapshot_at', new Date().toISOString());
  return { due: due.length, ok, failed };
}
