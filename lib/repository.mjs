import { STATUSES, KINDS, parseMovieKey } from '../public/domain.js';
import { AppError } from './shared.mjs';

const pageSize = 12;
const fields = `id,catalog_key AS movieKey,title,original,year,kind,
  CASE WHEN poster LIKE 'https://image.tmdb.org/t/p/%' THEN poster ELSE '' END AS poster,nickname,note,
  status,created_at AS createdAt,updated_at AS updatedAt,version,demo,
  (SELECT count(*) FROM supporters WHERE request_id=requests.id) AS supporters,
  EXISTS(SELECT 1 FROM supporters WHERE request_id=requests.id AND visitor=?) AS supported,
  (SELECT count(*) FROM nudges WHERE request_id=requests.id) AS nudges,
  EXISTS(SELECT 1 FROM nudges WHERE request_id=requests.id AND visitor=?) AS nudged`;
const query = (sql, ...args) => ({ sql, args });
const map = (value, fn) => (value?.then ? value.then(fn) : fn(value));
const missing = () => new AppError(404, '这条求片不存在。');
const dup = (id) => new AppError(409, '这部影片已在求片单中，无需重复提交。', { requestId: id });
const hasLegacy = query("SELECT 1 FROM requests WHERE catalog_key GLOB 'tt[0-9]*' LIMIT 1");
const valid = (m) => {
  const key = parseMovieKey(m.movieKey);
  return key && m.kind === (key.type === 'tv' ? 'series' : 'movie');
};
export const linkSql = `UPDATE requests SET catalog_key=?, title=?, original=?, year=?, poster=?
  WHERE catalog_key=? AND kind=? AND NOT EXISTS (SELECT 1 FROM requests WHERE catalog_key=?) RETURNING id`;
export const linkArgs = (m) => [
  m.movieKey,
  m.title,
  m.original,
  m.year,
  m.poster,
  m.legacyId,
  m.kind,
  m.movieKey,
];
const nudgeEvents = (viewer, column, value) => query(
  `SELECT created_at AS createdAt, visitor=? AS mine FROM nudges
   WHERE request_id=(SELECT id FROM requests WHERE ${column}=?) ORDER BY created_at DESC,visitor`,
  viewer, value,
);
const details = (viewer, column, value) => [
  query(`SELECT ${fields} FROM requests WHERE ${column}=?`, viewer, viewer, value),
  query(
    `SELECT status,message,created_at AS createdAt FROM history WHERE request_id=(SELECT id FROM requests WHERE ${column}=?) ORDER BY id DESC`,
    value,
  ),
  nudgeEvents(viewer, column, value),
];
const item = ([rows, history, nudgeEvents]) => {
  if (!rows.length) throw missing();
  return { ...rows[0], history, nudgeEvents };
};

// execute(statements, primary) must execute an ordered, all-or-nothing batch and return one row array per statement.
// The CLI can use a synchronous SQLite driver; network drivers return Promises. HTTP always awaits this interface.
export function createRepository(execute) {
  const run = (stmts, primary, fn) => map(execute(stmts, primary), fn);
  function find(movieKey, legacyId, kind, primary = false) {
    return run(
      [
        query(
          'SELECT id,status FROM requests WHERE catalog_key=? OR (catalog_key=? AND kind=?) ORDER BY (catalog_key=?) DESC LIMIT 1',
          movieKey,
          legacyId || null,
          kind || null,
          movieKey,
        ),
      ],
      primary,
      ([rows]) => rows[0],
    );
  }
  function link(m) {
    return valid(m) && /^tt\d{7,10}$/.test(m.legacyId)
      ? run([query(linkSql, ...linkArgs(m))], true, ([rows]) => rows[0]?.id || 0)
      : 0;
  }
  function create(m, nickname, note, viewer = 'initial') {
    if (!valid(m)) throw new AppError(400, 'TMDB 影片类型或编号无效。');
    const insert = () => {
      const at = new Date().toISOString();
      const statements = [
        query(
          `INSERT INTO requests(catalog_key,title,original,year,kind,poster,nickname,note,status,created_at,updated_at)
        VALUES(?,?,?,?,?,?,?,?,'pending',?,?)`,
          m.movieKey,
          m.title,
          m.original,
          m.year,
          m.kind,
          m.poster,
          nickname,
          note,
          at,
          at,
        ),
        query('INSERT INTO supporters SELECT id,? FROM requests WHERE catalog_key=?', viewer, m.movieKey),
        query(
          "INSERT INTO history(request_id,status,message,created_at) SELECT id,'pending','',? FROM requests WHERE catalog_key=?",
          at,
          m.movieKey,
        ),
        ...details(viewer, 'catalog_key', m.movieKey),
      ];
      // A competing submission rolls back the WHOLE batch. Resolve the winner on the primary, not via a connection-local rowid.
      const recover = (error) =>
        map(find(m.movieKey, null, null, true), (found) => {
          if (found) throw dup(found.id);
          throw error;
        });
      let value;
      try {
        value = execute(statements, true);
      } catch (err) {
        return recover(err);
      }
      return value?.then ? value.then((res) => item(res.slice(3)), recover) : item(value.slice(3));
    };
    // An exact legacy relink commits before the intentional duplicate response, preserving ID, votes and history.
    return map(link(m), (id) => {
      if (id) throw dup(id);
      return insert();
    });
  }
  function list({ q = '', kind = '', status = '', sort = 'newest', page = 1 } = {}, viewer = '') {
    if ((kind && !Object.hasOwn(KINDS, kind)) || (status && !Object.hasOwn(STATUSES, status)))
      throw new AppError(400, '筛选条件无效。');
    const orders = {
      newest: 'created_at DESC,id DESC',
      updated: 'updated_at DESC,id DESC',
      oldest: 'created_at ASC,id ASC',
    };
    if (!Object.hasOwn(orders, sort)) throw new AppError(400, '排序方式无效。');
    const filters = ['1=1'],
      args = [];
    if (kind) {
      filters.push('kind=?');
      args.push(kind);
    }
    if (q) {
      filters.push("instr(lower(title || ' ' || original || ' ' || catalog_key),lower(?))>0");
      args.push(q);
    }
    const counts = query(
      `SELECT status,count(*) AS n FROM requests WHERE ${filters.join(' AND ')} GROUP BY status`,
      ...args,
    );
    if (status) {
      filters.push('status=?');
      args.push(status);
    }
    const where = filters.join(' AND '),
      wanted = Math.max(1, Number.isSafeInteger(page) ? page : 1);
    const rows = query(
      `SELECT ${fields} FROM requests WHERE ${where} ORDER BY ${orders[sort]} LIMIT ${pageSize}
      OFFSET ${pageSize} * min(?,max(0,((SELECT count(*) FROM requests WHERE ${where})-1)/${pageSize}))`,
      viewer,
      viewer,
      ...args,
      wanted - 1,
      ...args,
    );
    return run([counts, rows], false, ([groups, items]) => {
      const counts = Object.fromEntries(Object.keys(STATUSES).map((s) => [s, 0]));
      for (const row of groups) counts[row.status] = row.n;
      counts.all = Object.values(counts).reduce((a, b) => a + b, 0);
      const total = status ? counts[status] : counts.all,
        pages = Math.max(1, Math.ceil(total / pageSize));
      return { items, counts, total, page: Math.min(wanted, pages), pages, pageSize };
    });
  }
  function react(id, viewer, nudge) {
    const insert = nudge
      ? "INSERT INTO nudges(request_id,visitor,created_at) SELECT id,?,strftime('%Y-%m-%dT%H:%M:%fZ','now')"
      : 'INSERT INTO supporters(request_id,visitor) SELECT id,?';
    return run(
      [
        query('SELECT status FROM requests WHERE id=?', id),
        query(
          `${insert} FROM requests WHERE id=? AND status='pending' ON CONFLICT(request_id,visitor) DO NOTHING`,
          viewer,
          id,
        ),
        ...(nudge ? [nudgeEvents(viewer, 'id', id)] : details(viewer, 'id', id)),
      ],
      true,
      (rows) => {
        if (!rows[0].length) throw missing();
        if (rows[0][0].status !== 'pending') throw new AppError(409, '本条求片已结束。');
        return nudge ? { nudges: rows[2].length, nudgeEvents: rows[2] } : item(rows.slice(2));
      },
    );
  }
  return {
    list,
    create,
    find,
    link: (m) => map(link(m), Boolean),
    hasUnlinked: () => run([hasLegacy], false, ([rows]) => Boolean(rows.length)),
    health: () =>
      run(
        [query("SELECT value FROM meta WHERE key='cloud_schema'")],
        false,
        ([rows]) => rows[0]?.value === '2',
      ),
    unlinked: (after = 0) =>
      run(
        [
          query(
            "SELECT id,catalog_key AS legacyId,kind FROM requests WHERE id>? AND catalog_key GLOB 'tt[0-9]*' ORDER BY id LIMIT 64",
            after,
          ),
        ],
        false,
        ([rows]) => rows,
      ),
    detail: (id, viewer = '') => run(details(viewer, 'id', id), false, item),
    annotate(movies, knownLegacy) {
      const old = movies.map((m) => knownLegacy(m.movieKey)),
        keys = [...new Set([...movies.map((m) => m.movieKey), ...old.filter(Boolean)])];
      return run(
        [
          hasLegacy,
          query(
            `SELECT id,status,kind,catalog_key AS key FROM requests WHERE catalog_key IN (${keys.map(() => '?').join(',') || 'NULL'})`,
            ...keys,
          ),
        ],
        false,
        ([legacy, rows]) => {
          const found = new Map(rows.map((r) => [r.key, r]));
          return movies.map((m, i) => {
            const prior = found.get(old[i]),
              hit = found.get(m.movieKey) || (prior?.kind === m.kind ? prior : null);
            return {
              ...m,
              requested: hit ? { id: hit.id, status: hit.status } : null,
              needsCheck: Boolean(legacy.length && !hit && old[i] === undefined),
            };
          });
        },
      );
    },
    support: (id, viewer) => react(id, viewer, false),
    nudge: (id, viewer) => react(id, viewer, true),
    update(id, status, message, version) {
      if (!Object.hasOwn(STATUSES, status)) throw new AppError(400, '请选择有效的处理状态。');
      const at = new Date().toISOString(),
        cond = "id=? AND version=? AND (status<>? OR ?<>'')",
        guard = [id, version, status, message];
      return run(
        [
          query(
            `INSERT INTO history(request_id,status,message,created_at) SELECT id,?,?,? FROM requests WHERE ${cond}`,
            status,
            message,
            at,
            ...guard,
          ),
          query(
            `UPDATE requests SET status=?,updated_at=?,version=version+1 WHERE ${cond} RETURNING id`,
            status,
            at,
            ...guard,
          ),
          ...details('', 'id', id),
        ],
        true,
        (rows) => {
          const record = item(rows.slice(2));
          if (rows[1].length) return record;
          if (record.version !== version) throw new AppError(409, '这条求片已被更新，请重新打开后再保存。');
          throw new AppError(400, '请变更状态或填写处理说明。');
        },
      );
    },
    hit(bucket, max, ttl, now = Date.now()) {
      return run(
        [
          query('DELETE FROM rate_limits WHERE expires_at<=?', now),
          query(
            `INSERT INTO rate_limits(bucket,hits,expires_at) VALUES(?,1,?) ON CONFLICT(bucket) DO UPDATE SET hits=min(rate_limits.hits+1,?) RETURNING hits`,
            bucket,
            now + ttl,
            max + 1,
          ),
        ],
        true,
        (rows) => {
          if (rows[1][0].hits > max) throw new AppError(429, '操作太频繁，请稍后再试。');
        },
      );
    },
    session: (key) =>
      run(
        [query('SELECT 1 FROM admin_sessions WHERE token_hash=? AND expires_at>?', key, Date.now())],
        true,
        ([rows]) => Boolean(rows.length),
      ),
    signIn: (oldKey, key, until, bucket) =>
      run(
        [
          query('DELETE FROM admin_sessions WHERE expires_at<=?', Date.now()),
          query('DELETE FROM admin_sessions WHERE token_hash=?', oldKey),
          query('INSERT INTO admin_sessions VALUES(?,?)', key, until),
          query('DELETE FROM rate_limits WHERE bucket=?', bucket),
        ],
        true,
        () => undefined,
      ),
    signOut: (key) => run([query('DELETE FROM admin_sessions WHERE token_hash=?', key)], true, () => undefined),
  };
}
