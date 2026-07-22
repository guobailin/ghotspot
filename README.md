# github-hotspot

GitHub 热点追踪网站，持续运行，数据来自四个维度：

- **Star 增速榜** — 每小时为追踪池里的 repo 存 star 快照，计算真实 24h / 7d 增量（GitHub API 不提供历史 star 数据，真实增速靠自己积累快照）
- **最近 30 天创建的新 repo** — GitHub Search `created:>=<30天前>`
- **AI Agent topic** — GitHub Search `topic:ai-agent` 及相邻 topic（ai-agents / llm-agent / mcp-server）
- **Hacker News 首发** — Algolia HN API 扫描首页与最新 story，解析其中的 GitHub 链接并关联

## 快速开始

```bash
cp .env.example .env      # 填入 GITHUB_TOKEN（可选，但无 token 限流很低）
npm install
npm start                 # 打开 http://localhost:3456
```

`npm start` 会同时启动 Web 服务和采集调度（HN 30min / 快照 1h / 发现 6h，启动时立即各跑一轮）。

也可以用系统 cron 代替常驻进程：

```bash
npm run collect           # 手动跑一轮采集后退出
```

## 数据说明

- 新入库的 repo 还没有历史快照时，增速列显示 `stars/年龄天数` 的近似值并标注「≈」；追踪满 24h 后显示真实增量
- 追踪池默认上限 200 个 repo（`SNAPSHOT_MAX_PER_RUN`），REST 5000 req/h 配额内很安全
- 数据库在 `data/hotspot.db`（SQLite，WAL 模式），删掉即重置

## API

| 路径 | 说明 |
| --- | --- |
| `GET /api/trending?window=24h\|7d` | 增速榜 |
| `GET /api/new` | 30 天新 repo 榜 |
| `GET /api/ai-agent` | AI Agent topic 榜 |
| `GET /api/hn` | HN 首发榜（带积分与首发时间） |
| `GET /api/repo/:owner/:name/history` | star 快照序列 |
| `GET /api/meta` | 各数据源上次抓取时间 |

## 测试

```bash
npm test
```
