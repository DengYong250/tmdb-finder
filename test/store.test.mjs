import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openStore } from '../lib/store.mjs';
import { readConfig } from '../lib/config.mjs';
import { byKey } from '../lib/catalog.mjs';

test('SQLite preserves a request and its history on restart, rejects duplicate IDs and stale writes', t => {
  const dir = mkdtempSync(join(tmpdir(), 'yingdan-test-'));
  const file = join(dir, 'test.sqlite'); let db = openStore(file);
  t.after(() => { db.close(); rmSync(dir, { recursive: true, force: true }); });
  assert.equal(db.list().total, 0);
  const m = byKey.get('movie:157336'), row = db.create(m, '访客', '原声版');
  assert.equal(row.status, 'pending'); assert.equal(row.history.length, 1);
  assert.throws(() => db.create(m, '访客', ''), { status: 409 });
  const updated = db.update(row.id, 'discarded', '版本不符', row.version);
  assert.equal(updated.history[0].message, '版本不符');
  assert.throws(() => db.update(row.id, 'completed', '', row.version), { status: 409 });
  db.close(); db = openStore(file, { demo: true });
  assert.equal(db.list().total, 1); assert.equal(db.detail(row.id).version, 2);
  assert.equal(db.list({ status: 'discarded', kind: 'movie', q: 'Interstellar' }).total, 1);
  assert.deepEqual(db.list({ status: 'pending' }).counts, { pending: 0, completed: 0, discarded: 1, all: 1 });
});
test('pagination, sort, search and count scopes use the same saved rows', t => {
  const db = openStore(':memory:'); t.after(() => db.close());
  const example = byKey.get('movie:157336'); db.create(example, '访客', '');
  for (let i = 1; i <= 15; i++) db.create({ ...example, movieKey: `movie:${i}`, legacyId: '', title: `测试片 ${i}` }, '访客', '');
  const first = db.list({ sort: 'oldest' }), last = db.list({ page: 99, sort: 'oldest' });
  assert.equal(first.total, 16); assert.equal(first.items.length + last.items.length, 16);
  assert.equal(last.page, last.pages); assert(first.items[0].id < last.items[0].id);
  assert.equal(db.list({ q: 'movie:157336' }).items[0].title, '星际穿越');
  assert.throws(() => db.list({ status: 'unknown' }), { status: 400 });
});
test('production does not silently accept or delete a demo database', t => {
  const dir = mkdtempSync(join(tmpdir(), 'yingdan-preview-')); t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'preview.sqlite'); let store = openStore(file, { demo: true });
  const total = store.list().total; assert(total > 0); store.close();
  assert.throws(() => openStore(file), /含预览示例/);
  store = openStore(file, { demo: true }); try { assert.equal(store.list().total, total); } finally { store.close(); }
});
test('unset or empty admin password uses the default; every nonempty override is preserved verbatim', t => {
  const dir = mkdtempSync(join(tmpdir(), 'yingdan-password-')); t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const settings of [{}, { HOST: '0.0.0.0' }, { NODE_ENV: 'production', PUBLIC_ORIGIN: 'https://movies.example.test', TRUSTED_PROXY_IP: '127.0.0.1' }]) {
    const env = { ...settings, TMDB_API_KEY: 'test-only' };
    assert.equal(readConfig(dir, env).password, '123456');
    assert.equal(readConfig(dir, { ...env, ADMIN_PASSWORD: '' }).password, '123456');
    for (const password of ['7', ' ', ' 片🎬#Aa! ', 'x'.repeat(300)]) {
      assert.equal(readConfig(dir, { ...env, ADMIN_PASSWORD: password }).password, password);
    }
  }
  assert.equal(existsSync(join(dir, '.local', 'admin-password.txt')), false);
});
test('cloud still requires TMDB credentials and uses a separate empty database', t => {
  const dir = mkdtempSync(join(tmpdir(), 'yingdan-config-')); t.after(() => rmSync(dir, { recursive: true, force: true }));
  const local = readConfig(dir, {}); assert.equal(local.host, '127.0.0.1');
  for (const env of [{ NODE_ENV: 'production' }, { HOST: '0.0.0.0' }]) assert.throws(() => readConfig(dir, env), /TMDB_READ_TOKEN/);
  const prod = readConfig(dir, { NODE_ENV: 'production', TMDB_READ_TOKEN: 'test-token' });
  assert.equal(prod.allowSamples, false); assert.equal(local.allowSamples, true);
  assert.equal(prod.demo, false); assert.equal(prod.host, '0.0.0.0'); assert.notEqual(prod.dbPath, local.dbPath);
  assert.throws(() => readConfig(dir, { NODE_ENV: 'production', PUBLIC_ORIGIN: 'http://example.test' }), /PUBLIC_ORIGIN/);
});
