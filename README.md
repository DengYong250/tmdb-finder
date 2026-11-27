# 映单 · 影视求片

访客通过 **TMDB（The Movie Database）** 找到电影或剧集，提交求片、跟进处理进度。管理员在后台更新状态并留下说明。网站不提供影片文件或播放服务。

## 在本机预览

需要 **Node.js 24**（内置 SQLite），没有第三方运行时依赖，不需要构建前端。Windows 可双击 `启动本地预览.cmd`；或在项目目录运行：

```sh
npm test
npm start
```

- 求片广场：<http://127.0.0.1:3210/>　管理后台：<http://127.0.0.1:3210/admin>
- 后台默认密码是 `123456`，本机和云端相同。设置 `ADMIN_PASSWORD` 并重启服务即可覆盖默认值，不限制长度或字符组合。旧版 `.local/admin-password.txt` 不再读取；如需沿用旧密码，请把它设置为 `ADMIN_PASSWORD`。
- 缺少 TMDB 凭据时，**仅本机开发预览**允许搜索 12 部内置样片，结果明确标注「非实时结果」。在这种模式下也可以提交、同求和更改状态。首次预览内有 7 条虚构的示例求片，后续修改写入 `data/preview.sqlite`，重启不会重置。
- 试一遍：点击「添加求片」，搜 `星际穿越`，或者粘贴 `https://www.themoviedb.org/movie/157336`。提交后在后台点击「处理」，改为「已完成」并填写说明，再回到广场查看进度。同一影片不会重复建立请求。

### 开启 TMDB 实时搜索

1. 登录自己的 TMDB 账号，在 [设置 → API](https://www.themoviedb.org/settings/api) 按要求申请访问权限，复制 **API Read Access Token**。这里不使用登录密码或会话令牌。
2. 用记事本打开项目根目录的 `.env`；如果是从 GitHub 克隆的全新项目，先把 `.env.example` 复制为 `.env`。将令牌填在下列等号右边，不加 `Bearer ` 前缀：

   ```dotenv
   TMDB_READ_TOKEN=
   ```

   如使用 v3 API Key，则改填 `TMDB_API_KEY=`；两者只需其一。**不要把真实凭据提交到 GitHub、贴在聊天里或写入前端。**
3. 本机预览会自动重新读取这两个凭据。保存后稍等片刻，重新打开「添加求片」搜索即可。云平台请更新 Secret 后重启服务。鉴权失败、限流或断网时会明确报错，**不会用样片冒充实时结果**。

## 检索与求片规则

- 实时片目信息只来自 TMDB 官方 v3 API。搜索使用 `/search/multi`、`language=zh-CN`、`include_adult=false`，只显示电影、剧集。支持中英文片名、标准 TMDB 影片链接、`movie:157336` 和 `tv:1396` 形式的编号。纯数字按片名搜索，不猜电影还是剧集。
- 优先展示 TMDB 的简体中文片名，有原名时另起一行；并非所有作品都有中文译名。海报来自 `image.tmdb.org`，缺图或加载失败有本地替代封面。电影和剧集编号独立，不会因数字相同而合并。
- 顶部输入框按片名或 TMDB 编号筛选已有求片。同一行的「添加求片」会把当前输入带入 TMDB 搜片窗口，不用再输入一遍；留空也可直接添加，快捷键为 Ctrl+K（Mac：⌘K）。求片可匿名，昵称、备注和管理员处理说明均公开，请不要填写联系方式。求片只有「待处理 / 已完成 / 已丢弃」三种状态，只有「待处理」可点击卡片上的「催促」。「已丢弃」不删除记录，管理员仍可改回「待处理」。旧版的「认领中」自动归入「待处理」，「已遗忘」归入「已丢弃」，保留原备注和处理时间线。
- 提交时服务端核实影片详情，保存片名及原名快照。数据库事务记录状态与历史，后台编辑冲突时提醒刷新。「催促」与「同求」独立计数。新求片的催促从 0 开始，提交者和旧同求记录不会自动算入；首次点击后卡片显示「1人催促」，无人催促时不显示人数。每个浏览器 Cookie 对同一求片只能催促一次。详情里的「同求」仍包含提交者。管理员会话在内存保存 8 小时，重启需重新登录。
- 旧版 SQLite 原地升级，保留求片 ID、备注、同求、状态和时间线。只在类型和编号可信匹配时关联 TMDB，未确认的条目保留为「历史条目」，不按名称猜测。配置凭据并备份后可运行 `npm run link:tmdb`：只向 TMDB `/find` 发送旧影片编号，再用详情中的外部编号交叉确认；不会把昵称和备注送出，也不会删除或合并求片。可安全重复运行。

## 配置与云部署

| 变量 | 说明 |
| --- | --- |
| `TMDB_READ_TOKEN` / `TMDB_API_KEY` | 服务端 TMDB 凭据，生产或非回环监听必填。两者均有时优先使用 Read Access Token。 |
| `NODE_ENV` | 云上设置 `production`（项目的 Dockerfile 已设置）。 |
| `ADMIN_PASSWORD` | 可选。不设置或值为空字符串时使用 `123456`；设置非空值后只接受该密码，区分大小写并保留首尾空格。默认值是公开的，公网部署建议在平台的 Secret 中覆盖。 |
| `HOST` / `PORT` | 本机默认 `127.0.0.1:3210`；生产默认 `0.0.0.0:3210`，端口可由平台注入。 |
| `DATA_DIR` | 默认 `./data`。云上必须挂载可写的持久磁盘。 |
| `DEMO_DATA` | 本机默认 `true`（`preview.sqlite`），生产默认 `false`（`requests.sqlite`）。只对新库初始化；切换不删除旧库。 |
| `PUBLIC_ORIGIN` | 浏览器实际访问的 HTTPS 来源，例如 `https://movies.example.com`，不带路径，尤其适用于反代重写 Host 时。 |
| `TRUSTED_PROXY_IP` | 可选：仅在固定可信的直连代理会覆盖 `X-Real-IP` 时填写该代理 IP，否则留空。默认按直连地址限流。 |

1. **先本地预览，再自行提交 GitHub**。`.gitignore` 和 `.dockerignore` 已排除 `.env`、本地密码、预览数据库及日志。不要上传线上 Secret 或把预览库当正式数据库。
2. 选择可运行 Node 24 或 Docker 且能挂载持久磁盘的平台，先部署单实例。GitHub Pages 等纯静态托管不能运行这个后台。项目不会自动提交、推送或部署。
3. 使用 `Dockerfile`，挂载 `/app/data`，确保 `node` 用户（通常 UID 1000）可写；也可直接用 Node 24，无构建，启动命令 `npm start`。配置上述 Secret、`DATA_DIR` 和 `PUBLIC_ORIGIN`。启用 HTTPS，健康检查路径为 `/api/health`。
4. 服务端需要能连接 `api.themoviedb.org`，访客浏览器加载海报时需要能连接 `image.tmdb.org`。上线前核对 [TMDB API 条款](https://www.themoviedb.org/api-terms-of-use)，商业用途请确认适用授权。
5. 定期使用 SQLite 在线备份，或停服后备份整个数据目录；运行中不要只复制主文件而遗漏 WAL。多实例或无状态平台需先改用共享数据库、会话与限流存储。

## 测试

- `npm test`：无需 TMDB 凭据；覆盖适配器、影片/剧集同号、上游错误、旧数据库保留、状态并发和 HTTP 接口。不会写入真实预览数据。
- 浏览器验收：安装 Python Playwright 和 Chromium（`python -m pip install playwright`、`python -m playwright install chromium`），运行 `python test/browser_smoke.py`。可用 `CHROME_PATH` 指定已安装的 Chrome。默认在独立临时库验证样片求片及管理流程；配置自己的凭据后加 `--live`，要求从真实 TMDB 找到《星际穿越》并验证提交、同求和状态更新。

![TMDB](public/tmdb-logo.svg)

This product uses the TMDB API but is not endorsed or certified by TMDB.
