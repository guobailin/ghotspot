import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { config } from './config.mjs';
import { getMeta, newsItems, openDb } from './db.mjs';
import { createGitHubClient } from './github.mjs';
import { startScheduler } from './scheduler.mjs';
import {
  aiAgentBoard,
  hnBoard,
  newReposBoard,
  repoHistory,
  trendingBoard,
} from './velocity.mjs';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.json': 'application/json; charset=utf-8',
};

function sendJson(res, data, status = 200) {
  const body = JSON.stringify(data);
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
  res.end(body);
}

function serveStatic(res, publicDir, urlPath) {
  const rel = urlPath === '/' ? 'index.html' : decodeURIComponent(urlPath).replace(/^\/+/, '');
  const file = path.normalize(path.join(publicDir, rel));
  if (!file.startsWith(publicDir + path.sep)) {
    res.writeHead(403);
    res.end();
    return;
  }
  fs.readFile(file, (err, data) => {
    if (err) {
      res.writeHead(404);
      res.end('not found');
      return;
    }
    res.writeHead(200, { 'content-type': MIME[path.extname(file)] ?? 'application/octet-stream' });
    res.end(data);
  });
}

export function createServer(db, { publicDir = config.publicDir } = {}) {
  return http.createServer((req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const p = url.pathname;
    try {
      if (p === '/api/trending') {
        return sendJson(res, { rows: trendingBoard(db, { window: url.searchParams.get('window') }) });
      }
      if (p === '/api/new') {
        return sendJson(res, { rows: newReposBoard(db) });
      }
      if (p === '/api/ai-agent') {
        return sendJson(res, { rows: aiAgentBoard(db) });
      }
      if (p === '/api/hn') {
        return sendJson(res, { rows: hnBoard(db) });
      }
      if (p === '/api/news') {
        const source = url.searchParams.get('source');
        const limit = Number(url.searchParams.get('limit') ?? 50);
        return sendJson(res, { rows: newsItems(db, { source, limit }) });
      }
      if (p === '/api/meta') {
        return sendJson(res, {
          lastDiscoverAt: getMeta(db, 'last_discover_at'),
          lastSnapshotAt: getMeta(db, 'last_snapshot_at'),
          lastHnAt: getMeta(db, 'last_hn_at'),
          lastAnalyzeAt: getMeta(db, 'last_analyze_at'),
          lastNewsAt: getMeta(db, 'last_news_at'),
          repoCount: db.prepare('SELECT COUNT(*) AS c FROM repos').get().c,
        });
      }
      const historyMatch = p.match(/^\/api\/repo\/([^/]+)\/([^/]+)\/history$/);
      if (historyMatch) {
        const history = repoHistory(db, `${historyMatch[1]}/${historyMatch[2]}`);
        return history ? sendJson(res, history) : sendJson(res, { error: 'not found' }, 404);
      }
      if (p.startsWith('/api/')) {
        return sendJson(res, { error: 'not found' }, 404);
      }
      return serveStatic(res, publicDir, p);
    } catch (err) {
      return sendJson(res, { error: err.message }, 500);
    }
  });
}

// 直接运行（node src/server.mjs）时启动服务 + 调度器；被测试 import 时不启动
if (process.argv[1] && import.meta.url === `file://${process.argv[1]}`) {
  const db = openDb(config.dbPath);
  const gh = createGitHubClient({ token: config.githubToken });
  const server = createServer(db);
  server.listen(config.port, () => {
    console.log(`[server] http://localhost:${config.port}`);
  });
  startScheduler(db, gh, config);
}
