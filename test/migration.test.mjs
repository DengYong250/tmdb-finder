import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../lib/http.mjs';
import { createSearch } from '../lib/search.mjs';
import { fileURLToPath } from 'node:url';
import { openStore } from '../lib/store.mjs';
import { byKey } from '../lib/catalog.mjs';

const temp = (t) => { const dir = mkdtempSync(join(tmpdir(), 'yingdan-legacy-')); t.after(() => rmSync(dir, { recursive:true, force:true })); return join(dir, 'requests.sqlite'); };

test('a database created by a newer release is not altered even in journal mode or schema', t => {
  const file = temp(t), future = new DatabaseSync(file); future.exec('CREATE TABLE future(x); PRAGMA user_version=5;'); future.close();
  assert.throws(() => openStore(file), /数据库版本高于/); const after = new DatabaseSync(file);
  try { assert.deepEqual(after.prepare('SELECT name FROM sqlite_schema').all().map(r => r.name), ['future']); assert.equal(after.prepare('PRAGMA journal_mode').get().journal_mode, 'delete'); } finally { after.close(); }
});

test('v3 to v4 starts nudges empty and keeps old support, notes, history and optimistic versions intact', t => {
  const file = temp(t); let before;
  let store = openStore(file);
  try {
    const row = store.create(byKey.get('movie:129'), '求片人', '原备注', 'owner');
    store.support(row.id, 'other'); store.update(row.id, 'pending', '原有处理说明', row.version);
    before = store.detail(row.id, 'owner');
  } finally { store.close(); }
  const old = new DatabaseSync(file); old.exec('DROP TABLE nudges; PRAGMA user_version=3;'); old.close();
  for (let pass = 0; pass < 2; pass++) {
    store = openStore(file);
    try {
      const { id } = before;
      if (!pass) assert.deepEqual(store.detail(id, 'owner'), { ...before, nudges: 0, nudged: 0 });
      assert.equal(store.nudge(id, 'owner').nudges, 1);
      assert.equal(store.nudge(id, 'owner').nudges, 1);
      assert.deepEqual(store.detail(id, 'owner'), { ...before, nudges: 1, nudged: 1 });
      const other = store.list({}, 'other').items[0];
      assert.equal(other.supporters, 2); assert.equal(other.supported, 1); assert.equal(other.nudges, 1); assert.equal(other.nudged, 0);
    } finally { store.close(); }
  }
});

test('v2 status migration keeps every request, timestamp, note, supporter and history entry on repeated startup', t => {
  const file = temp(t); let s = openStore(file);
  const setup = ['movie:129', 'movie:105', 'tv:1396'].map(key => s.create(byKey.get(key), '原访客', '保留备注', 'visitor'));
  const [a, b, c] = setup; s.support(a.id, 'other');
  s.update(a.id, 'pending', '正在核对', a.version);
  s.update(b.id, 'discarded', '版本不符', b.version);
  const interim = s.update(c.id, 'pending', '有待确认', c.version);
  s.update(c.id, 'completed', '已办结', interim.version);
  const expected = setup.map(({id}) => s.detail(id, 'other')); s.close();
  const old = new DatabaseSync(file);
  const req = old.prepare('UPDATE requests SET status=? WHERE id=?');
  const event = old.prepare('UPDATE history SET status=? WHERE request_id=? AND message=?');
  req.run('processing', a.id); event.run('processing', a.id, '正在核对');
  req.run('archived', b.id); event.run('archived', b.id, '版本不符');
  event.run('processing', c.id, '有待确认');
  old.exec('PRAGMA user_version=2'); old.close();
  for (let pass = 0; pass < 2; pass++) {
    s = openStore(file); try {
      assert.deepEqual(s.list().counts, { pending: 1, completed: 1, discarded: 1, all: 3 });
      for (const row of expected) assert.deepEqual(s.detail(row.id, 'other'), { ...row, version: row.version + Number(row.id !== c.id) });
      assert.throws(() => s.update(a.id, 'completed', '', expected[0].version), { status: 409 });
    } finally { s.close(); }
  }
});

test('TMDB selection detects an exact legacy duplicate before showing the submission form', async t => {
  const file = temp(t), store = openStore(file), oldId = 'tt9999999';
  const original = store.create({ ...byKey.get('tv:1396'), movieKey:'tv:42' }, '旧访客', '保留');
  const writer = new DatabaseSync(file); writer.prepare('UPDATE requests SET catalog_key=? WHERE id=?').run(oldId, original.id); writer.close();
  const show = { id:42, name:'一部剧', media_type:'tv' };
  const search = createSearch({ token:'test', fetcher:async url => Response.json(url.pathname.endsWith('/multi') ? {results:[show]} : {...show, external_ids:{imdb_id:oldId}}) });
  const server = createApp({store, search, password:'test-only-password', publicDir:fileURLToPath(new URL('../public/', import.meta.url))});
  try {
    await new Promise(r => server.listen(0,'127.0.0.1',r));
    const lookup = async q => (await (await fetch(`http://127.0.0.1:${server.address().port}/api/search?q=${encodeURIComponent(q)}`)).json()).items[0];
    assert.equal((await lookup('一部剧')).needsCheck,true); const exact = await lookup('tv:42');
    assert.equal(exact.requested.id,original.id); assert.equal(exact.needsCheck,false); assert.equal(exact.legacyId,undefined);
    assert.equal(store.find('movie:42', oldId, 'movie'), undefined); assert.equal(store.detail(original.id).movieKey,oldId);
  } finally { await new Promise(r => server.close(r)); store.close(); }
});

test('upgrade from original SQLite schema preserves IDs, votes and status history; uncertain matches are not guessed', t => {
  const dir = mkdtempSync(join(tmpdir(), 'yingdan-upgrade-')), file = join(dir,'requests.sqlite');
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  let s = openStore(file); const m = byKey.get('movie:157336');
  const a = s.create(m, '旧访客', '原备注', 'a'); s.support(a.id, 'b');
  const prev = s.update(a.id, 'completed', '旧处理记录', a.version);
  const other = { ...m, movieKey: 'tv:157336', kind: 'series', title: '旧版剧集', legacyId: '' };
  const b = s.create(other, '另一位', '', 'b'); s.close();
  const old = new DatabaseSync(file);
  old.exec('ALTER TABLE requests RENAME COLUMN catalog_key TO imdb_id; PRAGMA user_version=0;');
  const undo = old.prepare('UPDATE requests SET imdb_id=?, poster=? WHERE id=?');
  undo.run('tt0816692', 'https://old.invalid/cover.jpg', a.id); undo.run('tt9999999', 'https://old.invalid/cover.jpg', b.id); old.close();
  s = openStore(file); try {
    assert.equal(s.list().total, 2); const migrated = s.detail(a.id, 'b');
    assert.equal(migrated.movieKey, m.movieKey); assert.equal(migrated.supporters, 2); assert.equal(migrated.supported, 1);
    for (const key of ['status','createdAt','updatedAt','version','history','nickname','note']) assert.deepEqual(migrated[key], prev[key]);
    assert.equal(s.detail(b.id).movieKey, 'tt9999999'); assert.equal(s.detail(b.id).poster, '');
    assert.throws(() => s.create({ ...other, legacyId: 'tt9999999' }, '新访客', ''), err => err.status === 409 && err.details.requestId === b.id);
    assert.equal(s.detail(b.id).movieKey, 'tv:157336'); assert.equal(s.detail(b.id).supporters, 1); assert.equal(s.list().total, 2);
    assert.equal(s.find('tv:157336').id, b.id); assert.equal(s.find('movie:157336').id, a.id);
  } finally { s.close(); }
  s = openStore(file); try { assert.equal(s.detail(b.id).movieKey, 'tv:157336'); assert.equal(s.detail(a.id).history.length, 2); } finally { s.close(); }
});
