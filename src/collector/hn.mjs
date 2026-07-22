import { setMeta, upsertHnStory, upsertRepo } from '../db.mjs';
import { fetchHnStories, parseGitHubRepo } from '../hn.mjs';

/**
 * HN 任务（每 30min）：扫首页 + 最新 github.com story，
 * 解析出 repo 的 upsert 进追踪池并落 hn_stories；其余 story 也存档。
 */
export async function runHn(db, { fetchImpl = fetch } = {}) {
  const stories = await fetchHnStories(fetchImpl);
  let linked = 0;
  for (const s of stories) {
    const parsed = parseGitHubRepo(s.url);
    let repoId = null;
    if (parsed) {
      const row = upsertRepo(db, {
        fullName: parsed.fullName,
        url: `https://github.com/${parsed.fullName}`,
      }, 'hn');
      repoId = row.id;
      linked++;
    }
    upsertHnStory(db, { hnId: s.hnId, title: s.title, points: s.points, postedAt: s.postedAt, repoId });
  }
  setMeta(db, 'last_hn_at', new Date().toISOString());
  return { stories: stories.length, linked };
}
