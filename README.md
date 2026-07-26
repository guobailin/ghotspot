# ghotspot

GitHub 热点追踪 + 资讯聚合网站，HN 风格 UI，中文 LLM 分析。

## 架构

```
                        ┌─────────────────────────────────────────┐
                        │              外部数据源                   │
                        └──────┬──────────┬──────────┬────────────┘
                               │          │          │
                    ┌──────────▼─┐  ┌─────▼─────┐  ┌─▼──────────┐
                    │ GitHub API │  │ Algolia   │  │ news-      │
                    │ (REST)     │  │ HN API    │  │ aggregator │
                    │            │  │           │  │ (Python)   │
                    └──────┬─────┘  └─────┬─────┘  └─┬──────────┘
                           │              │           │
                    ┌──────▼──────────────▼───────────▼──────────┐
                    │            采集层 (scheduler)               │
                    │                                            │
                    │  discover ── 每6h: 搜索新repo/AI topic/热门  │
                    │  snapshot ── 每1h: star 快照 (200个/轮)     │
                    │  hn       ── 每30m: HN 首页 GitHub 链接     │
                    │  news     ── 每1h: 新闻聚合 (双模式)         │
                    │  analyze  ── 每2h: LLM 分析 + 标题翻译      │
                    └──────┬───────────────────┬─────────────────┘
                           │                   │
                    ┌──────▼─────┐      ┌──────▼──────┐
                    │  GitHub    │      │  LLM API    │
                    │  README    │      │  (Kimi k3)  │
                    │  (只抓不存) │      │             │
                    └────────────┘      └─────────────┘
                           │                   │
                    ┌──────▼───────────────────▼──────────┐
                    │         SQLite (WAL)                │
                    │                                      │
                    │  repos ─────────── 765 个 repo       │
                    │    + summary_zh, scene,              │
                    │      value_summary, audience         │
                    │  star_snapshots ── 17.6k 条快照      │
                    │  hn_stories ────── 849 条 HN 记录    │
                    │  news_items ────── 新闻 (14天 TTL)   │
                    │    + title_zh                        │
                    │  meta ──────────── 调度状态           │
                    └──────┬───────────────────────────────┘
                           │
                    ┌──────▼───────────────────────────────┐
                    │         HTTP API (server.mjs)        │
                    │                                      │
                    │  /api/trending    /api/new           │
                    │  /api/ai-agent    /api/hn            │
                    │  /api/news        /api/meta          │
                    │  /api/repo/:o/:n/history             │
                    └──────┬───────────────────────────────┘
                           │
                    ┌──────▼───────────────────────────────┐
                    │     前端 (public/) — HN 风格          │
                    │                                      │
                    │  Star增速 │ 新repo │ AI Agent │ HN首发│
                    │  HN资讯 │ GitHub资讯 │ 财经资讯        │
                    │                                      │
                    │  中文描述 · 场景 · 价值 · 受众         │
                    │  暗色主题 · 手动刷新                   │
                    └──────────────────────────────────────┘
```

### 数据流

```
GitHub API ──→ repos 表 ──→ README 采集(不存) ──→ LLM 分析 ──→ 中文摘要存回
                                                    │
news-aggregator ──→ news_items 表 ──→ LLM 翻译 ──→ 中文标题
                         │
                    GitHub URL 提取 ──→ 关联 repos 表 (黑名单过滤)
```

## 数据源

- **Star 增速榜** — 每小时 star 快照，计算真实 24h / 7d 增量
- **30 天新 repo** — GitHub Search `created:>=<30天前>`
- **AI Agent topic** — GitHub Search `topic:ai-agent` 及相邻 topic
- **Hacker News 首发** — Algolia HN API 扫描 GitHub 链接
- **资讯聚合** — news-aggregator (Hacker News / GitHub Trending / Wall Street CN)

## 快速开始

```bash
cp .env.example .env      # 填入 GITHUB_TOKEN + LLM_API_KEY
npm install
npm start                 # 打开 http://localhost:3456
```

`npm start` 同时启动 Web 服务和全部采集调度（启动时立即各跑一轮）。

## LLM 配置（可选）

不配 `LLM_API_KEY` 时分析和翻译自动跳过，不影响基础功能。

```bash
LLM_PROVIDER=kimi          # kimi / openai / ollama
LLM_API_KEY=sk-...         # API key
LLM_MODEL=kimi-k3          # 模型名
LLM_BASE_URL=              # 自定义端点（可选）
```

## 资讯配置（可选）

```bash
NEWS_AGGREGATOR_PATH=      # news-aggregator fetch_news.py 路径
NEWS_SOURCES=hackernews,github,wallstreetcn
NEWS_INTERVAL_MS=3600000
```

双模式：`data/news-feed.json` 存在且 < 2h 时直接读文件，否则异步执行 Python 脚本。

## API

| 路径 | 说明 |
| --- | --- |
| `GET /api/trending?window=24h\|7d` | 增速榜 |
| `GET /api/new` | 30 天新 repo 榜 |
| `GET /api/ai-agent` | AI Agent topic 榜 |
| `GET /api/hn` | HN 首发榜 |
| `GET /api/news?source=&limit=` | 资讯（可按来源过滤） |
| `GET /api/repo/:owner/:name/history` | star 快照序列 |
| `GET /api/meta` | 各数据源上次抓取时间 |

## 测试

```bash
npm test    # 48 tests
```
