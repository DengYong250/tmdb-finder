# 求片广场 · TMDB Finder

中文影视求片站。访客用 TMDB 搜索电影或剧集、提交求片、同求或催促；管理员处理「待处理 / 已完成 / 已丢弃」并公开进度。网站不提供视频文件或播放服务。

**可部署在 Cloudflare Workers、Cloudflare Pages 或 Vercel。** 静态页面和同域 `/api/*` 一起发布，云端不运行 `server.mjs`、不监听端口、不把数据库写入临时目录。三个目标共用一套业务代码，选择其中一个部署即可。

| 部署目标 | API 入口 | 持久存储 | 项目设置 |
| --- | --- | --- | --- |
| Cloudflare Workers + Static Assets | `cloudflare/worker.mjs` | D1 绑定 `DB` | 仓库根目录，`wrangler.jsonc` |
| Cloudflare Pages + Functions | `platforms/pages/functions/api/[[route]].js` | D1 绑定 `DB` | 根目录 `platforms/pages`，构建 `node build.mjs`，输出 `dist` |
| Vercel Functions | `api/gateway.js` | Turso / libSQL（HTTPS） | 仓库根目录，框架选 **Other**，Node 24.x，输出 `public`；路由由 `vercel.json` 配置 |
| 原有本机 / 自托管 Docker | `server.mjs` | 本机 SQLite | 仍支持现有数据库；Docker 才需要持久卷 `/app/data` |

## 共同的环境变量

在所选平台的 **运行时环境变量 / Secrets** 中设置，修改后重新部署。密钥永远不要放进 `public/`、提交 GitHub 或发在聊天里。

| 名称 | 用途 |
| --- | --- |
| `TMDB_READ_TOKEN` **或** `TMDB_API_KEY` | 云上必填其一。前者是 [TMDB 设置 → API](https://www.themoviedb.org/settings/api) 的 Read Access Token，不带 `Bearer `；后者是 v3 API Key。两者同时设置时优先用 Token。 |
| `ADMIN_PASSWORD` | 可选。省略或留空时后台密码为 `123456`；非空值按原文验证，不限制长度或字符组合。**这是公开的默认值，公网建议覆盖。** 改密码后原会话失效。 |
| `PUBLIC_ORIGIN` | 可选。如填写，使用该环境实际访问的 HTTPS 来源，例如 `https://movies.example.com`，不带路径或 `/admin`。生产域名不要套用到不同域名的预览部署。 |
| `TURSO_DATABASE_URL` / `TURSO_AUTH_TOKEN` | **仅 Vercel 必填**：数据库地址和有读写权限的服务端令牌。Cloudflare 使用 D1 绑定，不需要这两项。 |

Cloudflare / Vercel **不需要 `HOST`、`PORT`、`DATA_DIR` 或持久磁盘**。云数据库从空库开始，不会自动上传本机预览资料。预览部署请使用独立数据库，避免测试写入正式站。

## Cloudflare：Worker + D1

1. 在 **Workers & Pages → 创建 Worker → 导入 Git 仓库** 选择本仓库，根目录用仓库根目录，Worker 名称与 `wrangler.jsonc` 的 `name` 保持一致（默认 `tmdb-finder`）。已连接仓库的项目不用重新导入。
2. 将**生产分支的部署命令**设为 `npx wrangler deploy && npm run cf:migrate`。第一步发布 Worker：Wrangler [按名称复用或创建 D1](https://developers.cloudflare.com/workers/wrangler/configuration/#automatic-provisioning)，绑定为 `DB`，不用手填数据库 ID。第二步仅在发布成功后对该库应用尚未执行的 SQL 迁移，建立求片所需的表。构建使用的部署令牌需要该账号的 D1 编辑权限。不要让 PR 预览对生产库执行迁移。
3. 在 **Worker → 设置 → 变量和机密** 中添加 `TMDB_READ_TOKEN` 或 `TMDB_API_KEY`（二选一），公网建议同时设置 `ADMIN_PASSWORD`，保存并部署。它们是 Worker **运行时**机密，不是构建变量。根配置的 `keep_vars` 也会保留控制台设置的普通变量。
4. 打开 `/api/health`，应得到 `{"ok":true}`，再测试搜片和 `/admin`。如果之前因全零 ID 报 `10181`，请选择**包含修复的最新提交**部署；重试旧提交仍会失败。

如果已有数据库叫别的名字，请先把根 `wrangler.jsonc` 的 `database_name` 改成它的实际名字，绑定名仍用 `DB`。默认名称是 `tmdb-finder`。单独执行 `npx wrangler deploy`（或 `npm run cf:deploy`）**只发布，不建表**；需要时可在已登录正确账号的终端另行执行 `npm run cf:migrate`。

## Cloudflare：如果你使用的是 Pages

不要只上传 `public/`，那样只有网页、没有求片 API。

1. 创建或选择 D1，将真实 ID 填入 **`platforms/pages/wrangler.jsonc`**（绑定名称 `DB`），运行 `npx wrangler d1 migrations apply DB --cwd platforms/pages --remote`。
2. 在 Cloudflare Pages **连接 Git 仓库**。项目名称与 `platforms/pages/wrangler.jsonc` 的 `name` 保持一致（默认 `tmdb-finder-pages`）。根目录设为 `platforms/pages`，框架选 None，构建命令 `node build.mjs`，输出目录 `dist`。该目录的 `functions/` 处理 `/api/*`，并让 `/`、`/admin` 在本地和线上都返回对应页面；JS、CSS、图标直接由 Pages 静态服务提供。
3. 在 Pages 项目设置中确认 D1 绑定 `DB` 和上面的运行时 Secret，然后重新部署。后台是 `/admin`；可用 `/api/health` 验证数据库迁移。勿把生产 Secret 或生产绑定直接复用到不受信任的 PR 预览。

## Vercel：Functions + Turso

1. 在 Turso 创建一个支持 libSQL HTTP 接口的空库，取得 `libsql://…` 地址和数据库读写 Token。将 `TURSO_DATABASE_URL`、`TURSO_AUTH_TOKEN` 设置在你执行迁移的终端环境中（或未跟踪的本地 `.env`），运行 `npm ci`、`npm run db:turso`。迁移在事务中执行，重复运行会跳过已应用文件。
2. 在 Vercel 选择 **Add New Project → 导入 Git 仓库**。Root Directory 用仓库根目录，框架 **Other**，Node **24.x**，安装 `npm ci`，不需要前端构建命令，不要把 `npm start` 填为 Build Command。静态输出 `public` 和 API 重写规则已配置好。
3. 在目标环境添加两项 Turso 变量、一个 TMDB 凭据，以及可选的 `ADMIN_PASSWORD`，再点 **Deploy**。不要用 `file:` 或 `/tmp` 代替 Turso。检查 `/`、`/admin`、`/api/health`，然后提交一条测试求片并更新状态。

## 本地先预览

```sh
npm ci
npm test
npm run cf:migrate:local
npm run cf:dev
```

- **Worker 版：** <http://127.0.0.1:8787/>，后台 <http://127.0.0.1:8787/admin>。使用真正的本地 workerd 和独立的模拟 D1，无需云账户。状态保存在被 Git 忽略的 `.wrangler/`。本地密码/凭据可放在根目录私有 `.dev.vars` 或 `.env`。
- **Pages 版：** `npx wrangler d1 migrations apply DB --cwd platforms/pages --local`，然后 `npm run pages:dev`；打开 <http://127.0.0.1:8788/>。本地配置放在 `platforms/pages/.dev.vars`。
- **原本机版：** `npm start` 或 Windows 双击 `启动本地预览.cmd`，访问 <http://127.0.0.1:3210/>。继续使用 `data/preview.sqlite`，不会动 Worker 的本地库。首次本机预览可生成 7 条虚构示例；正式库不自动导入示例。旧版 `.local/admin-password.txt` 不再读取。
- **实时搜索：** 复制 `.env.example` 为 `.env` 后填写自己的 TMDB 凭据。本机 Node 预览自动重读这两项配置；Wrangler 修改绑定后可重启。未配置时只有明确开启的本地开发模式允许选内置样片；线上缺少凭据会报错，不会返回假搜索结果。`LOCAL_PREVIEW=1` 仅供本地 HTTP 回环地址测试，不应配置在线上。

## 旧数据与业务规则

- 不会自动迁移、删除或公开本机用户数据。如要迁移已有真实求片：先备份，在本机升级到当前 SQLite 结构，再执行 `npm run export:cloud -- --db data/preview.sqlite`（正式本机库可换为 `data/requests.sqlite`）。此命令**只读源库**，写入 `.local/exports/` 的私有 SQL。导出非演示求片、原 ID、状态版本、处理历史、同求及催促，不导出管理员会话、限流记录、密码或 TMDB 凭据。
- **只导入已完成迁移的空目标库**，勿把导出文件提交 GitHub。D1：`npx wrangler d1 execute DB --remote --file <导出的SQL文件>`（Pages 加 `--cwd platforms/pages` 并使用文件绝对路径）。Turso：用该库的 SQL shell 执行导出的 SQL。两平台若分别建库，其数据互相独立。
- 卡片上的「同求」计入「N人想看」（含提交者），人数气泡固定在 TMDB 编号或旧版标识正上方。在「进度 → 处理记录」里点「催促」，会新增一条与「已提交求片」同样式的时间线记录，显示数据库记下的实际时间；海报左下角标记「已催促」。同一浏览器重复点击不会新增记录或改写原时间，已结束的求片不能再催促。
- 已有云数据库升级时也需要应用 `0002_nudge_timestamps.sql`（D1 使用上面的迁移命令，Turso 使用 `npm run db:turso`）。旧版只记录了是否催促，没有保存时间：既有记录显示「时间未记录」，不会用发布时间或升级时间代替。
- 保留电影 / 剧集独立编号、已存在求片提示、乐观并发检查和状态历史。状态为「待处理 / 已完成 / 已丢弃」。管理员会话有效 8 小时，退出即时撤销；有效会话与限流存在数据库中，不依赖某一台函数实例。
- 老版文件库仍可原地升级；本机 `npm run link:tmdb` 可按 TMDB 确认的外部编号关联历史条目，绝不按名称猜测。正式环境请定期备份数据库。影片元数据和海报来自 TMDB；仓库不提供影片文件，商业使用请核对 [TMDB API 条款](https://www.themoviedb.org/api-terms-of-use)。

## 测试与结构

- `npm test`：离线验证共享 API、原 SQLite 迁移、D1 本地绑定和 libSQL、跨实例登录/退出、限流、并发求片去重、状态冲突、反应计数等。只使用隔离库。
- `npm run cf:build`：只做 Worker 打包检查，不上传。`npm run pages:build`：只构建 Pages 静态资源。
- 安装 Python Playwright + Chromium 后，`python test/browser_smoke.py --worker` 在独立临时 D1 中验收实际 Worker 的桌面/手机流程；换成 `--pages` 可验收 Pages Functions 与静态路由；加 `--live` 使用真实 TMDB。两项平台开关均省略时验收本机 Node 入口。`CHROME_PATH` 可指定已有 Chrome。
- `lib/api.mjs` 是平台无关的 Web `Request → Response` API；`lib/repository.mjs` 是共享事务和数据访问；`lib/cloud-store.mjs` 适配 D1 / libSQL；`migrations/` 是云数据库版本迁移。`public/` 不含服务器密钥。

![TMDB](public/tmdb-logo.svg)

This product uses the TMDB API but is not endorsed or certified by TMDB.
