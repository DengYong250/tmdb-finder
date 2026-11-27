import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createClient } from '@libsql/client';
import { getPlatformProxy, unstable_readConfig as readWranglerConfig } from 'wrangler';
import worker from '../cloudflare/worker.mjs';
import { onRequest as pages } from '../platforms/pages/functions/api/[[route]].js';
import gateway from '../api/gateway.js';
import { vercelHandler } from '../lib/vercel-app.mjs';
import { libsqlStore, d1Store } from '../lib/cloud-store.mjs';
import { migrateTurso } from '../scripts/migrate-turso.mjs';
import { byKey } from '../lib/catalog.mjs';

const local = { LOCAL_PREVIEW: '1' },
  base = 'http://127.0.0.1:8787';
const migrations = ['0001_initial.sql', '0002_nudge_timestamps.sql'];
const migrationSql = name => readFileSync(new URL(`../migrations/${name}`, import.meta.url), 'utf8');
async function contract(dispatch, repo) {
  // Alternating independently constructed handlers: the database is the ONLY shared state.
  let n = 0;
  const req = (path, data, cookie, method, ip = 'client-a') => {
    const headers = {
      'CF-Connecting-IP': ip,
      'x-vercel-forwarded-for': ip,
      'Content-Type': 'application/json',
      Origin: base,
    };
    if (cookie) headers.Cookie = cookie;
    return dispatch(
      new Request(base + path, {
        method: method ?? (data === undefined ? 'GET' : 'POST'),
        headers,
        body: data === undefined ? undefined : JSON.stringify(data),
      }),
      n++ % 2,
    );
  };
  const cookie = (r) => r.headers.get('set-cookie')?.split(';')[0];
  assert.deepEqual(await (await req('/api/health')).json(), { ok: true });
  const lookup = await (await req('/api/search?q=' + encodeURIComponent('星际穿越'))).json();
  assert.equal(lookup.items[0].movieKey, 'movie:157336');
  assert.equal(lookup.items[0].requested, null);
  const input = { movieKey: 'movie:157336', nickname: '观众', note: '原声' };
  const creates = await Promise.all([req('/api/requests', input), req('/api/requests', input)]);
  assert.deepEqual(creates.map((r) => r.status).sort(), [201, 409]);
  const ok = creates.find((r) => r.status === 201),
    row = await ok.json();
  assert.equal((await creates.find((r) => r.status === 409).json()).requestId, row.id);
  assert.equal(row.history.length, 1);
  assert.equal(row.supporters, 1);
  assert.equal(row.nudges, 0);
  const owner = cookie(ok),
    path = '/api/requests/' + row.id,
    edit = '/api/admin/requests/' + row.id;
  const clicks = await Promise.all([req(path + '/nudge', {}, owner), req(path + '/nudge', {}, owner)]);
  const [first, retry] = await Promise.all(clicks.map(r => r.json()));
  assert.deepEqual(retry, first);
  const at = first.nudgeEvents[0].createdAt;
  assert.equal(new Date(at).toISOString(), at);
  assert.deepEqual(first, { nudges: 1, nudgeEvents: [{ createdAt: at, mine: 1 }] });
  assert.equal((await (await req(path + '/support', {})).json()).supporters, 2);
  const filtered = await (await req('/api/requests?kind=movie&page=100&q=Interstellar')).json();
  assert.equal(filtered.page, 1);
  assert.equal(filtered.total, 1);
  assert.equal(filtered.items[0].id, row.id);
  const login = await req('/api/admin/login', { password: '123456' });
  assert.equal(login.status, 200);
  const admin = cookie(login);
  assert.equal((await (await req('/api/admin/session', undefined, admin)).json()).authenticated, true);
  const version = row.version;
  const edits = await Promise.all(
    ['completed', 'discarded'].map((status) => req(edit, { status, version, message: status }, admin, 'PATCH')),
  );
  assert.deepEqual(edits.map((r) => r.status).sort(), [200, 409]);
  const saved = await (await req(path)).json();
  assert.equal(saved.version, version + 1);
  assert.equal(saved.history.length, 2);
  assert.equal(saved.history[0].message, saved.status);
  const closed = await req(path + '/nudge', {});
  assert.equal(closed.status, 409);
  assert.equal(cookie(closed), undefined);
  assert.deepEqual((await repo.detail(row.id)).nudgeEvents, [{ createdAt: at, mine: 0 }]);
  await req('/api/admin/logout', {}, admin);
  assert.equal((await (await req('/api/admin/session', undefined, admin)).json()).authenticated, false);
  assert.equal((await req(edit, { status: 'pending', version: saved.version }, admin, 'PATCH')).status, 401);
  const attempts = await Promise.all(
    Array.from({ length: 9 }, () =>
      req('/api/admin/login', { password: 'incorrect' }, undefined, 'POST', 'client-b'),
    ),
  );
  assert.equal(attempts.filter((r) => r.status === 429).length, 1);
  assert.equal(attempts.filter((r) => r.status === 401).length, 8);
  assert.equal((await req('/api/no-such-route')).status, 404);
  assert.deepEqual((await repo.detail(row.id)).history, saved.history);
}

test('Workers Git deployment has a named D1 binding, no placeholder UUID and preserves dashboard variables', () => {
  const config = readWranglerConfig({ config: 'wrangler.jsonc' });
  const db = config.d1_databases.find((item) => item.binding === 'DB');
  assert.ok(db?.database_name, 'deploy and remote migrations must resolve the same named database');
  assert.notEqual(db.database_id, '00000000-0000-0000-0000-000000000000', 'a placeholder blocks automatic provisioning');
  assert.equal(config.keep_vars, true);
});

test('Workers and Pages run the shared cross-instance contract on a native D1 binding', async (t) => {
  const proxy = await getPlatformProxy({
    configPath: 'wrangler.jsonc',
    envFiles: [],
    persist: false,
    remoteBindings: false,
  });
  t.after(() => proxy.dispose());
  const db = proxy.env.DB;
  for (const name of migrations) {
    const statements = migrationSql(name).replace(/^--.*$/gm, '').split(';').map(s => s.trim()).filter(Boolean);
    await db.batch(statements.map(sql => db.prepare(sql)));
    assert.equal(await d1Store(db).health(), name === migrations.at(-1));
  }
  const env = { DB: db, ...local };
  await contract((request, i) => (i ? pages({ request, env }) : worker.fetch(request, env)), d1Store(db));
});
test('Vercel public and rewritten URLs share durable libSQL state; Turso migrations are repeatable', async (t) => {
  const client = createClient({ url: 'file::memory:' });
  t.after(() => client.close());
  assert.deepEqual(await migrateTurso(client), migrations);
  assert.deepEqual(await migrateTurso(client), []);
  const api = [0, 1].map(() => vercelHandler(local, () => libsqlStore(client)));
  await contract((request, i) => {
    if (!i) return api[i](request);
    const url = new URL(request.url);
    url.searchParams.set('__route', url.pathname.slice(5));
    url.pathname = '/api/gateway';
    return api[i](new Request(url, request));
  }, libsqlStore(client));
  // A failed child write must roll back the parent and its initial support.
  await client.execute(
    "CREATE TRIGGER fail_event BEFORE INSERT ON history BEGIN SELECT RAISE(ABORT,'test rollback'); END",
  );
  const store = libsqlStore(client);
  await assert.rejects(() => store.create(byKey.get('movie:129'), 'A', '', 'viewer'));
  assert.equal(await store.find('movie:129'), undefined);
});
test('cloud entry points do not silently use demo data or local disk in a public deployment', async () => {
  const r = new Request('https://movies.example.test/api/health');
  assert.equal((await worker.fetch(r, { LOCAL_PREVIEW: '1' })).status, 503);
  assert.equal(
    (await vercelHandler({ TMDB_API_KEY: 'test', TURSO_DATABASE_URL: 'file:/tmp/test.sqlite' })(r)).status,
    503,
  );
  assert.equal(typeof gateway.fetch, 'function');
});
