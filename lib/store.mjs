import { DatabaseSync } from 'node:sqlite';
import { STATUSES, KINDS, parseMovieKey, isPending } from '../public/domain.js';
import { byKey } from './catalog.mjs';
import { AppError } from './shared.mjs';
import { demoRows } from './demo.mjs';

const fields = `id, catalog_key AS movieKey, title, original, year, kind,
  CASE WHEN poster LIKE 'https://image.tmdb.org/t/p/%' THEN poster ELSE '' END AS poster, nickname, note,
  status, created_at AS createdAt, updated_at AS updatedAt, version, demo,
  (SELECT count(*) FROM supporters WHERE request_id=requests.id) AS supporters,
  EXISTS(SELECT 1 FROM supporters WHERE request_id=requests.id AND visitor=?) AS supported,
  (SELECT count(*) FROM nudges WHERE request_id=requests.id) AS nudges,
  EXISTS(SELECT 1 FROM nudges WHERE request_id=requests.id AND visitor=?) AS nudged`;
const schemaVersion = 4;
const pageSize = 12;
const iso = () => new Date().toISOString();

export function openStore(file, { demo = false } = {}) {
  const db = new DatabaseSync(file);
  const versionError = '数据库版本高于本程序支持的版本，未执行降级。';
  if (db.prepare('PRAGMA user_version').get().user_version > schemaVersion) { db.close(); throw new Error(versionError); }
  db.exec(`PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL;
    CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS requests (
      id INTEGER PRIMARY KEY, catalog_key TEXT NOT NULL UNIQUE, title TEXT NOT NULL, original TEXT NOT NULL,
      year INTEGER, kind TEXT NOT NULL, poster TEXT NOT NULL, nickname TEXT NOT NULL, note TEXT NOT NULL,
      status TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
      version INTEGER NOT NULL DEFAULT 1, demo INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS requests_created ON requests(created_at DESC, id DESC);
    CREATE INDEX IF NOT EXISTS requests_status ON requests(status, created_at DESC);
    CREATE TABLE IF NOT EXISTS supporters (
      request_id INTEGER NOT NULL REFERENCES requests(id), visitor TEXT NOT NULL,
      PRIMARY KEY(request_id, visitor)
    );
    CREATE TABLE IF NOT EXISTS history (
      id INTEGER PRIMARY KEY, request_id INTEGER NOT NULL REFERENCES requests(id),
      status TEXT NOT NULL, message TEXT NOT NULL, created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS history_request ON history(request_id, id DESC);`);
  if (!demo && db.prepare('SELECT 1 FROM requests WHERE demo=1 LIMIT 1').get()) {
    db.close(); throw new Error('该数据库含预览示例；请为正式运行指定独立的 DATA_DIR。原始数据未被删除。');
  }
  // The parent ID and child tables never change. Keep unverified old keys as historical records.
  const linkSQL = `UPDATE requests SET catalog_key=?, title=?, original=?, year=?, poster=?
    WHERE catalog_key=? AND kind=? AND NOT EXISTS (SELECT 1 FROM requests WHERE catalog_key=?)`;
  const linkArgs = m => [m.movieKey, m.title, m.original, m.year, m.poster, m.legacyId, m.kind, m.movieKey];
  try {
    tx(() => {
      const version = db.prepare('PRAGMA user_version').get().user_version;
      if (version > schemaVersion) throw new Error(versionError);
      if (version === schemaVersion) return;
      if (version < 2 && db.prepare('PRAGMA table_info(requests)').all().some(col => col.name === 'imdb_id')) {
        db.exec('ALTER TABLE requests RENAME COLUMN imdb_id TO catalog_key');
        const link = db.prepare(linkSQL);
        for (const m of byKey.values()) if (m.legacyId) link.run(...linkArgs(m));
      }
      if (version < 3) {
        const remapRequest = db.prepare('UPDATE requests SET status=?, version=version+1 WHERE status=?');
        const remapEvent = db.prepare('UPDATE history SET status=? WHERE status=?');
        for (const [old, next] of [['processing', 'pending'], ['archived', 'discarded']]) {
          remapRequest.run(next, old); remapEvent.run(next, old);
        }
      }
      // Only an explicit nudge creates a row. The requester's initial support and all older votes stay separate.
      db.exec(`CREATE TABLE IF NOT EXISTS nudges (
        request_id INTEGER NOT NULL REFERENCES requests(id), visitor TEXT NOT NULL,
        PRIMARY KEY(request_id, visitor)
      ) WITHOUT ROWID; PRAGMA user_version=${schemaVersion}`);
    });
  } catch (err) { db.close(); throw err; }
  const linkLegacy = db.prepare(linkSQL);
  const insert = db.prepare(`INSERT INTO requests(catalog_key,title,original,year,kind,poster,nickname,note,status,created_at,updated_at,demo)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`);
  const supportRow = db.prepare('INSERT OR IGNORE INTO supporters(request_id,visitor) VALUES(?,?)');
  const nudgeRow = db.prepare('INSERT INTO nudges(request_id,visitor) VALUES(?,?) ON CONFLICT(request_id,visitor) DO NOTHING');
  const nudgeTotal = db.prepare('SELECT count(*) AS nudges FROM nudges WHERE request_id=?');
  const stateRow = db.prepare('SELECT status,version FROM requests WHERE id=?');
  const event = db.prepare('INSERT INTO history(request_id,status,message,created_at) VALUES(?,?,?,?)');
  const setStatus = db.prepare('UPDATE requests SET status=?, updated_at=?, version=version+1 WHERE id=?');
  const detailRow = db.prepare(`SELECT ${fields} FROM requests WHERE id=?`);
  const events = db.prepare('SELECT status,message,created_at AS createdAt FROM history WHERE request_id=? ORDER BY id DESC');
  const existing = db.prepare('SELECT id,status FROM requests WHERE catalog_key=?');
  const legacyMatch = db.prepare('SELECT id,status FROM requests WHERE catalog_key=? AND kind=?');
  const anyLegacy = db.prepare("SELECT 1 FROM requests WHERE catalog_key GLOB 'tt[0-9]*' LIMIT 1");
  function tx(work) {
    db.exec('BEGIN IMMEDIATE');
    try { const result = work(); db.exec('COMMIT'); return result; }
    catch (error) { db.exec('ROLLBACK'); throw error; }
  }
  function add(movie, nickname, note, at, isDemo, viewer = 'initial') {
    const key = parseMovieKey(movie.movieKey);
    if (!key || movie.kind !== (key.type === 'tv' ? 'series' : 'movie')) throw new AppError(400, 'TMDB 影片类型或编号无效。');
    const duplicate = existing.get(movie.movieKey);
    if (duplicate) throw new AppError(409, '这部影片已在求片单中，无需重复提交。', { requestId: duplicate.id });
    const id = Number(insert.run(movie.movieKey, movie.title, movie.original, movie.year, movie.kind, movie.poster, nickname, note, 'pending', at, at, Number(isDemo)).lastInsertRowid);
    supportRow.run(id, viewer);
    event.run(id, 'pending', '', at);
    return id;
  }
  // Only consider seeding on first creation, never on each restart or on a production DB by default.
  tx(() => {
    if (db.prepare("SELECT 1 FROM meta WHERE key='initialized'").get()) return;
    if (demo) {
      for (const [movieKey, name, note, status, message, ageHours] of demoRows) {
        const submitted = Date.now() - ageHours * 3600000;
        const id = add(byKey.get(movieKey), name, note, new Date(submitted).toISOString(), true);
        if (status !== 'pending' || message) {
          const at = new Date(submitted + 3600000).toISOString();
          setStatus.run(status, at, id); event.run(id, status, message, at);
        }
      }
    }
    db.prepare("INSERT INTO meta(key,value) VALUES('initialized','1')").run();
  });
  function requirePending(id) {
    const row = stateRow.get(id);
    if (!row) throw new AppError(404, '这条求片不存在。');
    if (!isPending(row.status)) throw new AppError(409, '本条求片已结束。');
  }
  function detail(id, viewer = '') {
    const row = detailRow.get(viewer, viewer, id);
    if (!row) throw new AppError(404, '这条求片不存在。');
    return { ...row, history: events.all(id) };
  }
  function list({ q = '', kind = '', status = '', sort = 'newest', page = 1 } = {}, viewer = '') {
    if ((status && !Object.hasOwn(STATUSES, status)) || (kind && !Object.hasOwn(KINDS, kind))) throw new AppError(400, '筛选条件无效。');
    if (!['newest', 'updated', 'oldest'].includes(sort)) throw new AppError(400, '排序方式无效。');
    const where = ['1=1'], params = [];
    if (kind) { where.push('kind=?'); params.push(kind); }
    if (q) {
      where.push("instr(lower(title || ' ' || original || ' ' || catalog_key), lower(?)) > 0"); params.push(q);
    }
    const counts = Object.fromEntries(Object.keys(STATUSES).map(s => [s, 0]));
    for (const row of db.prepare(`SELECT status, count(*) AS n FROM requests WHERE ${where.join(' AND ')} GROUP BY status`).all(...params)) counts[row.status] = row.n;
    counts.all = Object.values(counts).reduce((a, b) => a + b, 0);
    const total = status ? counts[status] : counts.all;
    if (status) { where.push('status=?'); params.push(status); }
    const order = { newest: 'created_at DESC, id DESC', updated: 'updated_at DESC, id DESC', oldest: 'created_at ASC, id ASC' }[sort];
    const pages = Math.max(1, Math.ceil(total / pageSize));
    page = Math.max(1, Math.min(Number.isSafeInteger(page) ? page : 1, pages));
    const items = db.prepare(`SELECT ${fields} FROM requests WHERE ${where.join(' AND ')} ORDER BY ${order} LIMIT ? OFFSET ?`).all(viewer, viewer, ...params, pageSize, (page - 1) * pageSize);
    return { items, counts, total, page, pages, pageSize };
  }
  return {
    close: () => db.close(), detail, list,
    hasUnlinked: () => Boolean(anyLegacy.get()),
    find: (movieKey, legacyId, kind) => existing.get(movieKey) || (legacyId ? legacyMatch.get(legacyId, kind) : undefined),
    unlinked: (after = 0) => db.prepare("SELECT id, catalog_key AS legacyId, kind FROM requests WHERE id>? AND catalog_key GLOB 'tt[0-9]*' ORDER BY id LIMIT 64").all(after),
    link(movie) {
      const key = parseMovieKey(movie.movieKey);
      if (!key || movie.kind !== (key.type === 'tv' ? 'series' : 'movie') || !/^tt\d{7,10}$/.test(movie.legacyId)) return false;
      return linkLegacy.run(...linkArgs(movie)).changes === 1;
    },
    create(movie, nickname, note, viewer = 'initial') {
      const result = tx(() => {
        // A verified TMDB external ID can reconnect an old record, without a second vote or request.
        if (movie.legacyId && linkLegacy.run(...linkArgs(movie)).changes) return { linked: existing.get(movie.movieKey).id };
        return { item: detail(add(movie, nickname, note, iso(), false, viewer), viewer) };
      });
      if (result.linked) throw new AppError(409, '已找到这部影片原有的求片记录。', { requestId: result.linked });
      return result.item;
    },
    support: (id, viewer) => tx(() => {
      requirePending(id); supportRow.run(id, viewer);
      return detail(id, viewer);
    }),
    nudge: (id, viewer) => tx(() => {
      requirePending(id); nudgeRow.run(id, viewer);
      return nudgeTotal.get(id);
    }),
    update: (id, status, message, version) => tx(() => {
      if (!Object.hasOwn(STATUSES, status)) throw new AppError(400, '请选择有效的处理状态。');
      const old = stateRow.get(id);
      if (!old) throw new AppError(404, '这条求片不存在。');
      if (old.version !== version) throw new AppError(409, '这条求片已被更新，请重新打开后再保存。');
      if (old.status === status && !message) throw new AppError(400, '请变更状态或填写处理说明。');
      const at = iso(); setStatus.run(status, at, id); event.run(id, status, message, at);
      return detail(id);
    }),
  };
}
