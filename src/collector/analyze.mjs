import { incrementAnalyzeAttempts, newsWithoutTranslation, reposWithoutAnalysis, setMeta, updateNewsTitleZh, updateRepoAnalysis } from '../db.mjs';
import { analyzeRepo, createLLMClient, translateTitles } from '../llm.mjs';

const CHUNK_SIZE = 3;

/**
 * 批量分析任务：找出未分析的 repo，拉 README，调 LLM 生成中文分析。
 * 每轮最多 maxPerRun 个，3 并发。无 LLM key 时跳过。
 */
export async function runAnalyze(db, gh, config) {
  const llm = createLLMClient({
    provider: config.llm.provider,
    apiKey: config.llm.apiKey,
    model: config.llm.model,
    baseUrl: config.llm.baseUrl,
  });

  if (!llm) {
    return { skipped: true, reason: 'no LLM_API_KEY' };
  }

  const repos = reposWithoutAnalysis(db, config.analyzeMaxPerRun);
  if (!repos.length) {
    return { analyzed: 0 };
  }

  let analyzed = 0;
  let failed = 0;

  // 分批并发（chunking），每批 3 个
  for (let i = 0; i < repos.length; i += CHUNK_SIZE) {
    const chunk = repos.slice(i, i + CHUNK_SIZE);
    const results = await Promise.allSettled(
      chunk.map((repo) => analyzeOne(db, gh, llm, repo, config.githubToken)),
    );
    for (const r of results) {
      if (r.status === 'fulfilled') analyzed++;
      else failed++;
    }
  }

  setMeta(db, 'last_analyze_at', new Date().toISOString());

  // 顺带翻译未翻译的新闻标题
  let translated = 0;
  try {
    const untranslated = newsWithoutTranslation(db, 30);
    if (untranslated.length) {
      const titles = untranslated.map((r) => r.title);
      const zhTitles = await translateTitles(llm, titles);
      for (let i = 0; i < untranslated.length && i < zhTitles.length; i++) {
        updateNewsTitleZh(db, untranslated[i].id, zhTitles[i]);
        translated++;
      }
    }
  } catch { /* 翻译失败不阻塞主流程 */ }

  return { analyzed, failed, total: repos.length, translated };
}

async function analyzeOne(db, gh, llm, repo, githubToken) {
  try {
    // 拉 README（只抓不存，用完即弃）
    let readme = '';
    try {
      const headers = {
        accept: 'application/vnd.github.raw+json',
        'user-agent': 'github-hotspot',
      };
      if (githubToken) headers.authorization = `Bearer ${githubToken}`;
      const readmeRes = await fetch(
        `https://api.github.com/repos/${repo.full_name}/readme`,
        { headers },
      );
      if (readmeRes.ok) {
        readme = await readmeRes.text();
      }
    } catch {
      // README 拉取失败不阻塞分析，用空字符串继续
    }

    const result = await analyzeRepo(llm, repo, { readme });
    updateRepoAnalysis(db, repo.id, result);
  } catch (err) {
    incrementAnalyzeAttempts(db, repo.id);
    throw err;
  }
}
