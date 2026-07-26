import { runAnalyze } from './collector/analyze.mjs';
import { runDiscover } from './collector/discover.mjs';
import { runHn } from './collector/hn.mjs';
import { runNews } from './collector/news.mjs';
import { runSnapshot } from './collector/snapshot.mjs';

/**
 * 进程内调度：启动时按序立即跑一轮（hn 快、discover 填充池子并送免费快照、
 * snapshot 再精确刷新），之后按各自间隔循环。单个任务失败不影响其他任务。
 */
export function createJobs(db, gh, config) {
  return [
    ['hn', () => runHn(db), config.intervals.hnMs],
    ['discover', () => runDiscover(db, gh), config.intervals.discoverMs],
    ['snapshot', () => runSnapshot(db, gh, {
      maxPerRun: config.snapshotMaxPerRun,
      delayMs: config.snapshotDelayMs,
    }), config.intervals.snapshotMs],
    ['analyze', () => runAnalyze(db, gh, config), config.analyzeIntervalMs],
    ['news', () => runNews(db, gh, config), config.news.intervalMs],
  ];
}

export async function runOnce(db, gh, config, log = console.log) {
  for (const [name, fn] of createJobs(db, gh, config)) {
    try {
      const result = await fn();
      log(`[collector] ${name} ok: ${JSON.stringify(result)}`);
    } catch (err) {
      log(`[collector] ${name} failed: ${err.message}`);
    }
  }
}

export function startScheduler(db, gh, config, log = console.log) {
  const jobs = createJobs(db, gh, config);
  runOnce(db, gh, config, log); // 后台立即跑一轮，不阻塞服务启动
  const timers = jobs.map(([name, fn, interval]) =>
    setInterval(async () => {
      try {
        const result = await fn();
        log(`[collector] ${name} ok: ${JSON.stringify(result)}`);
      } catch (err) {
        log(`[collector] ${name} failed: ${err.message}`);
      }
    }, interval));
  for (const t of timers) t.unref?.();
  return () => timers.forEach(clearInterval);
}
