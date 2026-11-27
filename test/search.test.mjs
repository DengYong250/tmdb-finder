import test from 'node:test';
import assert from 'node:assert/strict';
import { createSearch, parseQuery } from '../lib/search.mjs';

const film = { media_type: 'movie', id: 105, title: '回到未来', original_title: 'Back to the Future', release_date: '1985-07-03', poster_path: '/poster.jpg' };
const show = { media_type: 'tv', id: 105, name: '欲望都市', original_name: 'Sex and the City', first_air_date: '1998-06-06', poster_path: null };
const ok = data => Response.json(data);

test('TMDB multi-search requests zh-CN, maps movie/TV independently and keeps the server credential private', async () => {
  let n = 0;
  const s = createSearch({ token: 'test-only-token', apiKey: 'unused', fetcher: async (url, opts) => {
    n++; assert.equal(url.origin, 'https://api.themoviedb.org'); assert.equal(url.pathname, '/3/search/multi');
    assert.equal(url.searchParams.get('query'), '回到未来'); assert.equal(url.searchParams.get('language'), 'zh-CN'); assert.equal(url.searchParams.get('include_adult'), 'false');
    assert.equal(opts.redirect, 'manual'); // Never forward credentials on redirects; supported by workerd and Node.
    assert.equal(opts.headers.Authorization, 'Bearer test-only-token'); assert.equal(url.searchParams.has('api_key'), false);
    return ok({ results: [film, show, { ...film, id: 2, media_type: 'person' }, { ...film, id: 3, adult: true }, film, { ...film, id: 4, title: '', poster_path: 'https://other.test/image' }] });
  } });
  const [r] = await Promise.all([s.query('回到未来'), s.query('回到未来')]); assert.equal(n, 1); assert.equal(r.source, 'tmdb');
  assert.deepEqual(r.items.map(x => x.movieKey), ['movie:105', 'tv:105', 'movie:4']);
  assert.deepEqual(r.items[0], { movieKey: 'movie:105', title: '回到未来', original: 'Back to the Future', year: 1985, kind: 'movie', poster: 'https://image.tmdb.org/t/p/w342/poster.jpg' });
  assert.equal(r.items[1].kind, 'series'); assert.equal(r.items[1].year, 1998); assert.equal(r.items[2].poster, ''); assert.equal(r.items[2].title, film.original_title);
  assert(!JSON.stringify(r).includes('test-only-token'));
});
test('only TMDB title links or typed IDs are dereferenced, and canonical detail is validated', async () => {
  assert.equal(parseQuery('https://www.themoviedb.org/tv/105-sex-and-the-city?language=zh-CN'), 'tv:105');
  assert.equal(parseQuery('themoviedb.org/movie/105'), 'movie:105'); assert.equal(parseQuery('1917'), '1917');
  for (const q of ['https://other.test/movie/105', 'https://www.themoviedb.org/person/12', 'tv:0', 'tt0088763']) assert.throws(() => parseQuery(q), { status: 400 });
  let calls = 0;
  const s = createSearch({ apiKey: 'test-only-v3', fetcher: async url => {
    calls++; assert.equal(url.pathname, '/3/tv/105'); assert.equal(url.searchParams.get('api_key'), 'test-only-v3');
    assert.equal(url.searchParams.get('append_to_response'), 'external_ids'); return ok({ ...show, external_ids: { imdb_id: 'tt0159206' } });
  } });
  const r = await s.query('https://www.themoviedb.org/tv/105'); assert.equal(r.items[0].movieKey, 'tv:105'); assert.equal(r.items[0].legacyId, undefined);
  assert.equal((await s.resolve('tv:105')).legacyId, 'tt0159206'); assert.equal(calls, 1);
  await assert.rejects(createSearch({token:'x', fetcher: async () => ok(film)}).resolve('movie:106'), { status: 502 });
});
test('samples are explicit, keyless and local only; real empty matches and errors never become sample results', async () => {
  const noNetwork = () => { throw new Error('unexpected network request'); };
  const demo = createSearch({ allowSamples: true, fetcher: noNetwork }); assert.equal(demo.mode, 'sample');
  assert.equal((await demo.query('星际穿越')).items[0].movieKey, 'movie:157336'); assert.equal((await demo.query('tv:1396')).source, 'sample');
  assert.equal(await demo.resolve('tv:9999999999'), null);
  await assert.rejects(createSearch({ fetcher: noNetwork }).query('星际穿越'), { status: 503 });
  const live = fetcher => createSearch({ token: 'test-only', allowSamples: true, fetcher });
  assert.deepEqual(await live(async () => ok({ results: [] })).query('回到未来'), { source: 'tmdb', items: [] });
  assert.equal(await live(async () => new Response(null, { status: 404 })).resolve('movie:105'), null);
  for (const status of [401, 403, 500]) await assert.rejects(live(async () => new Response(null, { status })).query('星际穿越'), { status: 503 });
  await assert.rejects(live(async () => ok({})).query('bad'), { status: 502 });
  let n = 0; const busy = live(async () => { n++; return new Response(null, { status: 429, headers: { 'Retry-After': '60' } }); });
  await assert.rejects(busy.query('a'), /限流/); await assert.rejects(busy.query('b'), /限流/); assert.equal(n, 1);
});
