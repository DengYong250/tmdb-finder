import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { byKey } from './catalog.mjs';
import { demoRows } from './demo.mjs';
import { createRepository, linkSql, linkArgs } from './repository.mjs';

// Local-only adapter and historical migrations. Neither serverless entry imports this file.
const schema = readFileSync(new URL('../migrations/0001_initial.sql', import.meta.url), 'utf8');
const nudgeTimes = readFileSync(new URL('../migrations/0002_nudge_timestamps.sql', import.meta.url), 'utf8');
const localVersion = 5;
export function openStore(file, { demo = false } = {}) {
  const db = new DatabaseSync(file),
    versionError = '数据库版本高于本程序支持的版本，未执行降级。';
  function transaction(work, write = true) {
    db.exec(write ? 'BEGIN IMMEDIATE' : 'BEGIN');
    try {
      const result = work();
      db.exec('COMMIT');
      return result;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }
  try {
    if (db.prepare('PRAGMA user_version').get().user_version > localVersion) throw new Error(versionError);
    db.exec('PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL;');
    transaction(() => {
      const version = db.prepare('PRAGMA user_version').get().user_version;
      if (version > localVersion) throw new Error(versionError);
      db.exec(schema);
      if (!demo && db.prepare('SELECT 1 FROM requests WHERE demo=1 LIMIT 1').get())
        throw new Error('该数据库含预览示例；请为正式运行指定独立的 DATA_DIR。原始数据未被删除。');
      if (
        version < 2 &&
        db
          .prepare('PRAGMA table_info(requests)')
          .all()
          .some((c) => c.name === 'imdb_id')
      ) {
        db.exec('ALTER TABLE requests RENAME COLUMN imdb_id TO catalog_key');
        const link = db.prepare(linkSql);
        for (const m of byKey.values()) if (m.legacyId) link.all(...linkArgs(m));
      }
      if (version < 3)
        for (const [old, next] of [
          ['processing', 'pending'],
          ['archived', 'discarded'],
        ]) {
          db.prepare('UPDATE requests SET status=?,version=version+1 WHERE status=?').run(next, old);
          db.prepare('UPDATE history SET status=? WHERE status=?').run(next, old);
        }
      if (version < 5) {
        const hasTime = db.prepare('PRAGMA table_info(nudges)').all().some((c) => c.name === 'created_at');
        if (!hasTime) db.exec(nudgeTimes);
        else {
          // A schema imported from a cloud database can have the column but no local version stamp.
          db.exec("CREATE INDEX IF NOT EXISTS nudges_request_time ON nudges(request_id,created_at DESC); UPDATE meta SET value='2' WHERE key='cloud_schema'");
        }
        db.exec('PRAGMA user_version=5');
      }
      if (db.prepare("SELECT 1 FROM meta WHERE key='initialized'").get()) return;
      if (demo)
        for (const [key, name, note, status, message, age] of demoRows) {
          const m = byKey.get(key),
            time = Date.now() - age * 3600000,
            at = new Date(time).toISOString();
          const id = db
            .prepare(
              `INSERT INTO requests(catalog_key,title,original,year,kind,poster,nickname,note,status,created_at,updated_at,demo) VALUES(?,?,?,?,?,?,?,?,'pending',?,?,1)`,
            )
            .run(key, m.title, m.original, m.year, m.kind, m.poster, name, note, at, at).lastInsertRowid;
          db.prepare("INSERT INTO supporters VALUES(?,'initial')").run(id);
          const event = db.prepare('INSERT INTO history(request_id,status,message,created_at) VALUES(?,?,?,?)');
          event.run(id, 'pending', '', at);
          if (status !== 'pending' || message) {
            const t = new Date(time + 3600000).toISOString();
            db.prepare('UPDATE requests SET status=?,updated_at=?,version=version+1 WHERE id=?').run(
              status,
              t,
              id,
            );
            event.run(id, status, message, t);
          }
        }
      db.prepare("INSERT INTO meta VALUES('initialized','1')").run();
    });
    const repo = createRepository((statements, write) =>
      transaction(() => statements.map(({ sql, args }) => db.prepare(sql).all(...args)), write),
    );
    return { ...repo, close: () => db.close() };
  } catch (error) {
    db.close();
    throw error;
  }
}
