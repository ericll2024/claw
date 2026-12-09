# Traeclaw deployment skill

本项目线上部署由两部分组成：Cloudflare Pages 托管前端网页和 Pages API，Cloudflare Workers 承载后端逻辑、D1 数据库绑定以及每 5 分钟执行一次的 Cron 任务。

## Deployment targets

| Target | Project/config | Responsibility |
|---|---|---|
| Cloudflare Pages | project `traeclaw` / `claw.mftbrp.top` | `web/` 前端及 `web/functions/` API |
| Cloudflare Workers | `wrangler.toml` / Worker `traeclaw` | `worker/index.js`、D1 binding `DB`、Cron |
| Cloudflare D1 | database `traeclaw-db` | 线上业务数据 |

当前 Worker Cron 配置为 `*/5 * * * *`，即每 5 分钟触发一次。配置来源是 [`wrangler.toml`](wrangler.toml)。

## Prerequisites

- 在项目目录 `/Users/eric/Documents/project/code/traeclaw/code` 执行命令。
- Node.js、npm/npx 和 Wrangler 可用。
- Wrangler 已完成 Cloudflare 登录，或当前 Shell 已配置具备 Pages/Workers/D1 权限的 `CLOUDFLARE_API_TOKEN`。
- 本机存在构建脚本：
  `/Users/eric/.gemini/antigravity/brain/2d217c05-6bb3-46e0-af63-13096e4e6954/scratch/build_worker.py`。

首次使用该机器时，可先执行：

```bash
npx wrangler login
```

不要把 API Token、密码或其他密钥写入本文件、Git、命令输出或提交记录。

## Full deployment

代码修改后，按以下顺序部署 Pages 和 Workers：

```bash
cd /Users/eric/Documents/project/code/traeclaw/code

# 1. 根据当前代码重新生成 Worker bundle
python3 /Users/eric/.gemini/antigravity/brain/2d217c05-6bb3-46e0-af63-13096e4e6954/scratch/build_worker.py

# 2. 将 API 源文件同步到 Pages Functions 目录
cp 'functions/api/[[path]].js' 'web/functions/api/[[path]].js'

# 3. 部署前端及 Pages API
npx wrangler pages deploy ./web --project-name=traeclaw --commit-dirty=true

# 4. 部署 Worker、D1 绑定和 Cron 配置
npx wrangler deploy
```

`functions/api/[[path]].js` 是 API 源文件；部署 Pages 前必须同步到 `web/functions/api/[[path]].js`。构建脚本负责重新生成 Worker 侧产物，不能只部署静态网页而跳过构建和 Worker 发布。

## Scenario deployments

### Frontend-only changes

适用于 `web/index.html`、`web/app.js`、`web/index.css` 等仅影响网页展示的修改：

```bash
cd /Users/eric/Documents/project/code/traeclaw/code
npx wrangler pages deploy ./web --project-name=traeclaw --commit-dirty=true
```

### API or backend logic changes

适用于 `functions/api/[[path]].js` 或会影响 Worker bundle 的后端修改：

```bash
cd /Users/eric/Documents/project/code/traeclaw/code

python3 /Users/eric/.gemini/antigravity/brain/2d217c05-6bb3-46e0-af63-13096e4e6954/scratch/build_worker.py
cp 'functions/api/[[path]].js' 'web/functions/api/[[path]].js'

npx wrangler pages deploy ./web --project-name=traeclaw --commit-dirty=true
npx wrangler deploy
```

### Worker trigger or Cloudflare binding changes

适用于 [`wrangler.toml`](wrangler.toml) 中的 Worker 名称、D1 绑定、兼容日期或 Cron 配置修改：

```bash
cd /Users/eric/Documents/project/code/traeclaw/code
npx wrangler deploy
```

### Worker source-only changes

如果只修改 Worker 源代码且不涉及 Pages API 或前端，可重新构建并发布 Worker：

```bash
cd /Users/eric/Documents/project/code/traeclaw/code
python3 /Users/eric/.gemini/antigravity/brain/2d217c05-6bb3-46e0-af63-13096e4e6954/scratch/build_worker.py
npx wrangler deploy
```

## Pre-deployment checks

部署前按第一性原理检查发布对象是否完整：

1. 页面变更必须进入 Pages；API 变更必须同时进入 Pages Functions 和 Worker bundle；Cron/D1 配置变更必须进入 Worker。
2. 同步 API 文件后确认两份文件一致：

   ```bash
   cmp 'functions/api/[[path]].js' 'web/functions/api/[[path]].js'
   ```

3. 检查工作区差异和语法错误：

   ```bash
   git diff --check
   node --check 'functions/api/[[path]].js'
   node --check 'web/functions/api/[[path]].js'
   ```

   如果项目新增了其他 JavaScript 入口，也应对对应入口执行 `node --check` 或项目测试命令。
4. 发布完成后分别确认 Pages 与 Worker 的部署结果；不要只根据本地构建成功判断线上 Cron 已生效。
5. 任何失败部署先保留 Wrangler 输出和版本信息，再决定是否回滚；不要删除 D1 数据或覆盖线上配置来“修复”部署问题。

## Deployment model

```text
source API / frontend
        │
        ├── web/ + web/functions/ ──> Cloudflare Pages ──> claw.mftbrp.top
        │
        └── build_worker.py ──> worker/index.js ──> Cloudflare Workers
                                             │
                                             ├── D1: traeclaw-db
                                             └── Cron: */5 * * * *
```
