import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openStore } from '../lib/store.mjs';
import { byKey } from '../lib/catalog.mjs';
import { exportBusiness } from '../scripts/export-cloud.mjs';

test('opt-in cloud export preserves business IDs, arbitrary notes, votes and history but never demo rows or sessions', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'cloud-export-')),
    file = join(dir, 'preview.sqlite');
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const source = openStore(file, { demo: true });
  let row;
  const note = "引号' 与换行\n还有\u0000字符";
  try {
    row = source.create({ ...byKey.get('movie:129'), movieKey: 'movie:424242' }, '测试', note, 'owner');
    source.nudge(row.id, 'other');
    source.update(row.id, 'completed', '已处理', row.version);
    source.signIn('', 'never-export-this-session', Date.now() + 500000, 'rate');
  } finally {
    source.close();
  }
  const legacy = new DatabaseSync(file);
  try { legacy.prepare('INSERT INTO nudges(request_id,visitor) VALUES(?,?)').run(row.id, 'old-visitor'); }
  finally { legacy.close(); }
  const read = new DatabaseSync(file, { readOnly: true }),
    target = new DatabaseSync(':memory:');
  try {
    let sql = '';
    assert.equal(
      exportBusiness(read, (chunk) => (sql += chunk)),
      1,
    );
    assert(!sql.includes('never-export'));
    for (const name of ['0001_initial.sql', '0002_nudge_timestamps.sql'])
      target.exec(readFileSync(new URL(`../migrations/${name}`, import.meta.url), 'utf8'));
    target.exec(sql);
    const dates = db => db.prepare('SELECT visitor,created_at FROM nudges WHERE request_id=? ORDER BY visitor').all(row.id);
    assert.deepEqual(dates(target), dates(read));
    assert.equal(dates(target)[0].created_at, null);
    assert.match(dates(target)[1].created_at, /Z$/);
    const data = target.prepare('SELECT id,hex(note) AS noteHex,status,version FROM requests').all();
    assert.equal(data.length, 1);
    assert.equal(data[0].id, row.id);
    assert.equal(data[0].noteHex, Buffer.from(note, 'utf8').toString('hex').toUpperCase());
    assert.equal(data[0].status, 'completed');
    assert.equal(data[0].version, 2);
    for (const [table, n] of [
      ['history', 2],
      ['supporters', 1],
      ['nudges', 2],
      ['admin_sessions', 0],
      ['rate_limits', 0],
    ])
      assert.equal(target.prepare(`SELECT count(*) AS n FROM ${table}`).get().n, n);
  } finally {
    read.close();
    target.close();
  }
});
