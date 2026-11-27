import { DatabaseSync } from 'node:sqlite';
import { closeSync, mkdirSync, openSync, unlinkSync, writeSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

// An explicit read-only export, never part of deployment. No settings, sessions, limits, or synthetic demo rows.
const tables = {
  requests:
    'id,catalog_key,title,original,year,kind,poster,nickname,note,status,created_at,updated_at,version,demo',
  history: 'id,request_id,status,message,created_at',
  supporters: 'request_id,visitor',
  nudges: 'request_id,visitor,created_at',
};
// Serialize inside SQLite: reading TEXT into JS via node:sqlite can truncate embedded NULs.
// Numeric identifiers also stay exact even above JavaScript's safe integer range.
const sqlValue = (c) =>
  `CASE typeof(${c}) WHEN 'text' THEN 'CAST(X''' || hex(${c}) || ''' AS TEXT)' ELSE quote(${c}) END AS ${c}`;
export function exportBusiness(db, write) {
  if (db.prepare('PRAGMA user_version').get().user_version !== 5)
    throw new Error('请先用本机版本升级旧数据库，或使用与数据库匹配的程序。');
  db.exec('BEGIN');
  let count = 0;
  try {
    for (const [table, columns] of Object.entries(tables)) {
      const condition =
        table === 'requests' ? 'demo=0' : 'request_id IN (SELECT id FROM requests WHERE demo=0)';
      const names = columns.split(','),
        selection = names.map(sqlValue).join(',');
      for (const row of db.prepare(`SELECT ${selection} FROM ${table} WHERE ${condition}`).iterate()) {
        write(`INSERT INTO ${table}(${columns}) VALUES(${names.map((c) => row[c]).join(',')});\n`);
        if (table === 'requests') count++;
      }
    }
    db.exec('COMMIT');
    return count;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const [flag, file] = process.argv.slice(2);
  if (flag !== '--db' || !file) {
    console.error('用法：npm run export:cloud -- --db data/preview.sqlite');
    process.exitCode = 1;
  } else {
    const dir = join('.local', 'exports');
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const target = join(dir, `requests-${randomUUID()}.sql`);
    const db = new DatabaseSync(file, { readOnly: true });
    let fd;
    try {
      fd = openSync(target, 'wx', 0o600);
      const count = exportBusiness(db, (line) => writeSync(fd, line));
      console.log(`已导出 ${count} 条非演示求片及其关联记录：${target}。仅导入已迁移的空库。`);
    } catch (err) {
      if (fd !== undefined) {
        closeSync(fd);
        fd = undefined;
        unlinkSync(target);
      }
      throw err;
    } finally {
      if (fd !== undefined) closeSync(fd);
      db.close();
    }
  }
}
