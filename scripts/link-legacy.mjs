import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { openStore } from '../lib/store.mjs';
import { readConfig } from '../lib/config.mjs';
import { createSearch } from '../lib/search.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
if (existsSync(join(root, '.env'))) process.loadEnvFile(join(root, '.env'));
const config = readConfig(root);
const search = createSearch({ token: config.tmdbToken, apiKey: config.tmdbApiKey });
if (search.mode !== 'live') throw new Error('请先在本地 .env 或平台环境变量配置 TMDB 凭据。');
if (!existsSync(config.dbPath)) throw new Error('没有找到待升级的数据库；请确认 DATA_DIR 和 DEMO_DATA。');
const store = openStore(config.dbPath, { demo: config.demo });
let after = 0, scanned = 0, linked = 0;
try {
  for (;;) {
    const rows = store.unlinked(after); if (!rows.length) break;
    for (const row of rows) {
      const movie = await search.forLegacy(row.legacyId, row.kind);
      after = row.id; scanned++;
      if (movie && store.link(movie)) linked++;
      await pause(300);
    }
  }
} catch (err) { console.error(`关联暂停：${err.message}`); process.exitCode = 1; }
finally { store.close(); console.log(`已核对 ${scanned} 条历史记录，关联 ${linked} 条。未确认的不作改动，可稍后重跑。`); }
