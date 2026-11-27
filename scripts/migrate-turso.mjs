import { readFileSync, readdirSync } from 'node:fs';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { connectTurso } from '../lib/turso.mjs';

export async function migrateTurso(db, dir = fileURLToPath(new URL('../migrations/', import.meta.url))) {
  await db.execute('CREATE TABLE IF NOT EXISTS app_migrations (name TEXT PRIMARY KEY NOT NULL)');
  const files = readdirSync(dir)
    .filter((n) => /^\d+_[\w-]+\.sql$/.test(n))
    .sort();
  const applied = [];
  for (const name of files) {
    const sql = readFileSync(join(dir, name), 'utf8'),
      tx = await db.transaction('write');
    try {
      const found = await tx.execute({ sql: 'SELECT 1 FROM app_migrations WHERE name=?', args: [name] });
      if (!found.rows.length) {
        await tx.executeMultiple(sql);
        await tx.execute({ sql: 'INSERT INTO app_migrations(name) VALUES(?)', args: [name] });
        applied.push(name);
      }
      await tx.commit();
    } finally {
      tx.close();
    }
  }
  return applied;
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  let db;
  try {
    db = connectTurso(process.env);
    const files = await migrateTurso(db);
    console.log(files.length ? `已应用：${files.join(', ')}` : '数据库迁移已是最新。');
  } catch {
    console.error('迁移失败。请确认 TURSO_DATABASE_URL、TURSO_AUTH_TOKEN、写权限和网络；未输出凭据。');
    process.exitCode = 1;
  } finally {
    db?.close();
  }
}
