import { parseMovieKey } from '../public/domain.js';
import { byKey, sampleMatches } from './catalog.mjs';
import { AppError, TimedMap, text } from './shared.mjs';

const apiRoot = 'https://api.themoviedb.org/3/';
const imageRoot = 'https://image.tmdb.org/t/p/w342';
const linkError = () => new AppError(400, '请输入片名、TMDB 影片链接，或 movie:157336 / tv:1396 这样的编号。');
export function parseQuery(input) {
  const q = text(input, 2048, '搜索词');
  if (!q) throw new AppError(400, '请输入电影或剧集名称。');
  if (/^(?:movie|tv):/i.test(q)) { const key = q.toLowerCase(); if (!parseMovieKey(key)) throw linkError(); return key; }
  if (/^tt\d+$/i.test(q)) throw linkError();
  if (/^(?:[\w+.-]+:\/\/|(?:www\.)?themoviedb\.org\/|www\.)/i.test(q)) {
    let u; try { u = new URL(q.includes('://') ? q : `https://${q}`); } catch { throw linkError(); }
    if (!['http:', 'https:'].includes(u.protocol) || !['www.themoviedb.org', 'themoviedb.org'].includes(u.hostname) || u.port || u.username || u.password) throw linkError();
    const parts = /^\/(movie|tv)\/([1-9]\d{0,9})(?:-[^/]+)?\/?$/.exec(u.pathname);
    if (!parts) throw linkError();
    return `${parts[1]}:${parts[2]}`;
  }
  return text(q, 120, '片名'); // Pure numbers may be film titles (e.g. 1917); never guess movie vs. TV from a number.
}
const string = value => typeof value === 'string' ? value.trim().slice(0, 320) : '';
function fromTMDB(row, type = row?.media_type) {
  if (!row || !['movie', 'tv'].includes(type) || row.adult === true || !Number.isSafeInteger(row.id)) return null;
  const movieKey = `${type}:${row.id}`;
  if (!parseMovieKey(movieKey)) return null;
  const film = type === 'movie', original = string(film ? row.original_title : row.original_name);
  const title = string(film ? row.title : row.name) || original;
  if (!title) return null;
  const date = film ? row.release_date : row.first_air_date;
  const poster = typeof row.poster_path === 'string' && /^\/[A-Za-z0-9_-]+\.(?:jpg|jpeg|png|webp)$/i.test(row.poster_path) ? imageRoot + row.poster_path : '';
  return { movieKey, title, original: original || title, year: typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date) ? Number(date.slice(0, 4)) : null, kind: film ? 'movie' : 'series', poster };
}
const publicMovie = ({ movieKey, title, original, year, kind, poster }) => ({ movieKey, title, original, year, kind, poster });

export function createSearch({ token = '', apiKey = '', allowSamples = false, fetcher = fetch } = {}) {
  const mode = token || apiKey ? 'live' : allowSamples ? 'sample' : 'unconfigured';
  const queries = new TimedMap(512), details = new TimedMap(2048), pending = new Map();
  let pausedUntil = 0;
  function cached(cache, key, ttl, load) {
    const hit = cache.get(key); if (hit !== undefined) return Promise.resolve(hit);
    if (pending.has(key)) return pending.get(key);
    if (pending.size >= 16) throw new AppError(503, '搜索请求较多，请稍后再试。');
    const job = load().then(value => { cache.set(key, value, ttl); return value; }).finally(() => pending.delete(key));
    pending.set(key, job); return job;
  }
  async function read(path, params = {}) {
    if (mode !== 'live') throw new AppError(503, '尚未配置 TMDB 凭据，请联系管理员。');
    if (Date.now() < pausedUntil) throw new AppError(503, 'TMDB 暂时限流，请稍后再试。');
    const url = new URL(path, apiRoot); url.search = new URLSearchParams({ language: 'zh-CN', ...params });
    const headers = { Accept: 'application/json' };
    if (token) headers.Authorization = `Bearer ${token}`; else url.searchParams.set('api_key', apiKey);
    // Don't echo upstream URLs, errors or bodies; they can contain an API key.
    let r; try { r = await fetcher(url, { headers, redirect: 'manual', signal: AbortSignal.timeout(6500) }); }
    catch { throw new AppError(503, '无法连接 TMDB，请稍后重试。'); }
    if (r.status === 404 && path !== 'search/multi') return null;
    if (r.status === 401 || r.status === 403) throw new AppError(503, 'TMDB 认证失败，请管理员检查服务端凭据。');
    if (r.status === 429) {
      const raw = r.headers.get('retry-after'); const ms = raw && /^\d+$/.test(raw) ? Number(raw) * 1000 : Date.parse(raw) - Date.now();
      pausedUntil = Date.now() + (Number.isFinite(ms) ? Math.max(1000, ms) : 30000);
      throw new AppError(503, 'TMDB 暂时限流，请稍后再试。');
    }
    if (!r.ok) throw new AppError(503, 'TMDB 暂时未能提供影片信息，请稍后重试。');
    try { return await r.json(); } catch { throw new AppError(502, 'TMDB 未返回有效数据，请稍后重试。'); }
  }
  async function resolve(movieKey) {
    const key = parseMovieKey(movieKey); if (!key) throw linkError();
    if (mode === 'sample') return byKey.get(movieKey) || null;
    return cached(details, `detail/${movieKey}`, 15 * 60000, async () => {
      const row = await read(`${key.type}/${key.id}`, { append_to_response: 'external_ids' });
      if (row === null) return null;
      if (row?.id !== key.id) throw new AppError(502, 'TMDB 返回的影片编号不匹配，请重新选片。');
      const movie = fromTMDB(row, key.type); if (!movie) return null;
      const legacyId = row.external_ids?.imdb_id || row.imdb_id;
      // Only TMDB's own detail response may establish a link to a request from an older installation.
      return { ...movie, legacyId: typeof legacyId === 'string' && /^tt\d{7,10}$/.test(legacyId) ? legacyId : '' };
    });
  }
  async function query(input) {
    const q = parseQuery(input), source = mode === 'sample' ? 'sample' : 'tmdb';
    if (parseMovieKey(q)) { const movie = await resolve(q); return { source, items: movie ? [publicMovie(movie)] : [] }; }
    if (mode === 'sample') return { source, items: sampleMatches(q).slice(0, 12).map(publicMovie) };
    return cached(queries, `search/${q.toLowerCase()}`, 5 * 60000, async () => {
      const data = await read('search/multi', { query: q, include_adult: 'false', page: '1' });
      if (!Array.isArray(data?.results)) throw new AppError(502, 'TMDB 未返回有效的搜索结果。');
      const found = new Map();
      for (const row of data.results) { const movie = fromTMDB(row); if (movie && !found.has(movie.movieKey)) found.set(movie.movieKey, movie); }
      return { source, items: [...found.values()].slice(0, 12) };
    });
  }
  // Optional one-time migration; even TMDB /find results must pass an exact detail cross-check.
  async function forLegacy(legacyId, kind) {
    if (mode !== 'live') throw new AppError(503, '关联历史求片需要 TMDB 凭据。');
    if (!/^tt\d{7,10}$/.test(legacyId) || !['movie', 'series'].includes(kind)) return null;
    const type = kind === 'series' ? 'tv' : 'movie';
    const data = await read(`find/${legacyId}`, { external_source: 'imdb_id' });
    const hits = data?.[`${type}_results`];
    if (!Array.isArray(hits) || hits.length !== 1 || hits[0]?.adult || !Number.isSafeInteger(hits[0]?.id)) return null;
    const key = `${type}:${hits[0].id}`; if (!parseMovieKey(key)) return null;
    const movie = await resolve(key); return movie?.legacyId === legacyId ? movie : null;
  }
  const knownLegacy = movieKey => (mode === 'sample' ? byKey.get(movieKey) : details.get(`detail/${movieKey}`))?.legacyId;
  return { mode, query, resolve, forLegacy, knownLegacy };
}
