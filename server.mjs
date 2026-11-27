import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { readConfig } from './lib/config.mjs';
import { openStore } from './lib/store.mjs';
import { createCatalogRuntime } from './lib/catalog-runtime.mjs';
import { createApp } from './lib/http.mjs';

const root = fileURLToPath(new URL('.', import.meta.url));
const envFile = join(root, '.env');
const inherited = { token: process.env.TMDB_READ_TOKEN, apiKey: process.env.TMDB_API_KEY };
if (existsSync(envFile)) process.loadEnvFile(envFile);
const config = readConfig(root);
const store = openStore(config.dbPath, { demo: config.demo });
const search = createCatalogRuntime(config, envFile, inherited);
const server = createApp({ ...config, store, search, publicDir: join(root, 'public') });
server.once('error', e => {
  console.error(e.code === 'EADDRINUSE' ? `端口 ${config.port} 已被使用。若预览已启动，请直接打开；否则请更改 PORT。` : e.message);
  search.close(); store.close(); process.exitCode = 1;
});
server.listen(config.port, config.host, () => {
  const host = config.host.includes(':') ? `[${config.host}]` : config.host;
  console.log(`影视求片已启动：http://${host}:${config.port}/\n后台入口：/admin\n数据库：${config.dbPath}`);
  console.log(config.tmdbToken || config.tmdbApiKey ? '影片检索：TMDB，简体中文优先。' : '本地演示：尚未配置 TMDB 凭据，仅可搜索内置样片。');
  if (!process.env.ADMIN_PASSWORD) console.warn('管理后台正在使用公开的默认密码。公网部署建议设置 ADMIN_PASSWORD 后重启服务。');
});
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => {
  server.close(() => { search.close(); store.close(); process.exit(0); });
  setTimeout(() => process.exit(1), 8000).unref();
});
