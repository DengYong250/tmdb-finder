import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { createCatalogRuntime } from '../lib/catalog-runtime.mjs';
import { createSearch } from '../lib/search.mjs';

test('local preview reloads TMDB credentials without restarting sessions or the database', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'yingdan-cred-')), file = join(dir, '.env');
  writeFileSync(file, 'TMDB_READ_TOKEN=\n');
  const r = createCatalogRuntime({ allowSamples: true, tmdbToken: '', tmdbApiKey: '' }, file, {});
  async function until(mode) { for (let i = 0; i < 40 && r.mode !== mode; i++) await pause(100); assert.equal(r.mode, mode); }
  try {
    assert.equal(r.mode, 'sample'); await pause(150); writeFileSync(file, 'TMDB_READ_TOKEN=test-only-local-switch\n'); await until('live');
    writeFileSync(file, 'TMDB_READ_TOKEN=\n'); await until('sample'); assert.equal((await r.query('星际穿越')).source, 'sample');
  } finally { r.close(); rmSync(dir,{recursive:true,force:true}); }
});

test('history migration requires unique, type-consistent TMDB find result and matching external ID', async () => {
  const id = 'tt9999999'; let find, verified = id, detailCalls = 0;
  const s = createSearch({ token: 'test', fetcher: async url => {
    if (url.pathname === `/3/find/${id}`) { assert.equal(url.searchParams.get('external_source'), 'imdb_id'); return Response.json(find); }
    detailCalls++; assert.equal(url.pathname, '/3/tv/105'); return Response.json({ id:105, name:'一部剧', external_ids:{imdb_id:verified} });
  } });
  find = { tv_results: [], movie_results:[{id:105}] }; assert.equal(await s.forLegacy(id,'series'), null);
  find = { tv_results:[{id:105},{id:106}] }; assert.equal(await s.forLegacy(id,'series'), null); assert.equal(detailCalls,0);
  find = { tv_results:[{id:105}] }; const result = await s.forLegacy(id,'series'); assert.equal(result.legacyId,id); assert.equal(result.movieKey,'tv:105');
  const ambiguous = createSearch({ token:'test', fetcher: async url => Response.json(url.pathname.includes('/find/') ? find : { id:105, name:'同名作品', external_ids:{imdb_id:'tt0000001'} }) });
  assert.equal(await ambiguous.forLegacy(id,'series'), null);
});
