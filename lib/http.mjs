import { createServer } from 'node:http';
import { isIP } from 'node:net';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join, extname } from 'node:path';
import { parseMovieKey } from '../public/domain.js';
import { AppError, TimedMap, text } from './shared.mjs';

const types = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.png': 'image/png', '.woff2': 'font/woff2' };
const digest = input => createHash('sha256').update(input).digest();
const sessionTTL = 8 * 3600000;
function getAssets(dir, production) {
  const assets = new Map();
  function scan(path, prefix) {
    for (const entry of readdirSync(path, { withFileTypes: true })) {
      const name = `${prefix}/${entry.name}`, file = join(path, entry.name);
      if (entry.isDirectory()) scan(file, name);
      else if (entry.isFile() && types[extname(file)]) assets.set(name, { file, bytes: production ? readFileSync(file) : null, type: types[extname(file)] });
    }
  }
  scan(dir, '');
  return assets;
}
const bodyLimit = 8192;
async function jsonBody(req, maxBytes = bodyLimit) {
  if (!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] || '')) throw new AppError(415, '请求必须为 JSON 格式。');
  const chunks = []; let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > maxBytes) throw new AppError(413, '提交内容过长。');
    chunks.push(chunk);
  }
  try {
    const data = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (!data || Array.isArray(data) || typeof data !== 'object') throw new Error();
    return data;
  } catch { throw new AppError(400, '提交内容格式不正确。'); }
}

export function createApp({ store, search, password, production = false, publicOrigin, trustedProxy, publicDir }) {
  const assets = getAssets(publicDir, production);
  const sessions = new TimedMap(512), rates = new TimedMap(6000);
  const secret = digest(password);
  // Keep logins bounded, but allow even a long configured password sent as JSON \uXXXX escapes.
  const loginBodyLimit = Math.max(bodyLimit, 128 + 6 * password.length);
  function limit(key, max, ttl) {
    let window = rates.get(key);
    if (!window) { window = { hits: 0 }; rates.set(key, window, ttl); }
    if (++window.hits > max) throw new AppError(429, '操作太频繁，请稍后再试。');
  }
  const cookieKey = production ? '__Host-yingdan_admin' : 'yingdan_admin';
  const viewerCookie = production ? '__Host-yingdan_viewer' : 'yingdan_viewer';
  const cookie = (value, age) => `${cookieKey}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${age}${production ? '; Secure' : ''}`;
  return createServer({ requestTimeout: 15000, headersTimeout: 12000 }, async (req, res) => {
    const json = (status, value) => { res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(value)); };
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' https://image.tmdb.org; connect-src 'self'; font-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'; object-src 'none'");
    try {
      const url = new URL(req.url, 'http://localhost'), path = url.pathname, method = req.method;
      if (!path.startsWith('/api/')) {
        const asset = assets.get(({ '/': '/index.html', '/admin': '/admin.html', '/admin/': '/admin.html' })[path] || path);
        if (!asset || !['GET', 'HEAD'].includes(method)) throw new AppError(404, '没有这个页面。');
        const bytes = asset.bytes ?? readFileSync(asset.file);
        res.writeHead(200, { 'Content-Type': asset.type, 'Content-Length': bytes.length });
        return res.end(method === 'HEAD' ? undefined : bytes);
      }
      if (!['GET', 'HEAD'].includes(method)) {
        if (req.headers['sec-fetch-site'] === 'cross-site') throw new AppError(403, '请在本站页面进行此操作。');
        if (req.headers.origin) {
          let u; try { u = new URL(req.headers.origin); } catch { /* invalid origin */ }
          if (!u || (publicOrigin ? u.origin !== publicOrigin : u.origin !== `${production ? 'https' : 'http'}://${req.headers.host}`)) throw new AppError(403, '请在本站页面进行此操作。');
        }
      }
      const peer = (req.socket.remoteAddress || '').replace(/^::ffff:/, '');
      const realIP = req.headers['x-real-ip'];
      const ip = trustedProxy && peer === trustedProxy.replace(/^::ffff:/, '') && typeof realIP === 'string' && isIP(realIP) ? realIP : peer;
      const rawToken = (req.headers.cookie || '').split(/;\s*/).find(x => x.startsWith(cookieKey + '='))?.slice(cookieKey.length + 1) || '';
      const tokenKey = /^[a-f0-9]{64}$/.test(rawToken) ? digest(rawToken).toString('hex') : '';
      const admin = Boolean(tokenKey && sessions.get(tokenKey));
      const rawViewer = (req.headers.cookie || '').split(/;\s*/).find(x => x.startsWith(viewerCookie + '='))?.slice(viewerCookie.length + 1) || '';
      let viewer = /^[a-f0-9]{48}$/.test(rawViewer) ? digest(rawViewer).toString('hex') : '';
      function withViewer(write) {
        if (viewer) return write(viewer);
        const token = randomBytes(24).toString('hex'), key = digest(token).toString('hex');
        const result = write(key); // Don't set an identifying cookie for a rejected or closed request.
        viewer = key;
        res.setHeader('Set-Cookie', `${viewerCookie}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=15552000${production ? '; Secure' : ''}`);
        return result;
      }
      if (path === '/api/health' && method === 'GET') return json(200, { ok: true });
      if (path === '/api/catalog' && method === 'GET') return json(200, { provider: 'tmdb', mode: search.mode });
      if (path === '/api/admin/session' && method === 'GET') return json(200, { authenticated: admin });
      if (path === '/api/admin/login' && method === 'POST') {
        limit(`login:${ip}`, 8, 15 * 60000);
        const { password: input } = await jsonBody(req, loginBodyLimit);
        if (typeof input !== 'string' || !timingSafeEqual(secret, digest(input))) throw new AppError(401, '管理员密码不正确。');
        rates.delete(`login:${ip}`);
        sessions.delete(tokenKey);
        const token = randomBytes(32).toString('hex'); sessions.set(digest(token).toString('hex'), true, sessionTTL);
        res.setHeader('Set-Cookie', cookie(token, sessionTTL / 1000));
        return json(200, { authenticated: true });
      }
      if (path === '/api/admin/logout' && method === 'POST') {
        await jsonBody(req); sessions.delete(tokenKey); res.setHeader('Set-Cookie', cookie('', 0));
        return json(200, { authenticated: false });
      }
      if (path === '/api/search' && method === 'GET') {
        const q = text(url.searchParams.get('q'), 2048, '搜索词');
        if (!q) throw new AppError(400, '请输入片名或 TMDB 影片链接。');
        limit(`search:${ip}`, 90, 60000);
        const result = await search.query(q);
        const legacy = store.hasUnlinked();
        return json(200, { ...result, items: result.items.map(movie => {
          const oldId = legacy ? search.knownLegacy(movie.movieKey) : undefined;
          const requested = store.find(movie.movieKey, oldId, movie.kind) || null;
          return { ...movie, requested, needsCheck: legacy && !requested && oldId === undefined };
        }) });
      }
      if (path === '/api/requests' && method === 'GET') {
        const get = key => url.searchParams.get(key) || '';
        return json(200, store.list({ q: text(get('q'), 120, '片名'), kind: get('kind'), status: get('status'), sort: get('sort') || 'newest', page: Number(get('page') || 1) }, viewer));
      }
      if (path === '/api/requests' && method === 'POST') {
        limit(`submit:${ip}`, 16, 10 * 60000);
        const b = await jsonBody(req);
        if (!parseMovieKey(b.movieKey)) throw new AppError(400, '请选择 TMDB 搜索结果中的电影或剧集。');
        const nickname = text(b.nickname, 24, '昵称') || '匿名影迷', note = text(b.note, 240, '求片备注');
        const movie = await search.resolve(b.movieKey);
        if (!movie) throw new AppError(400, '未能确认影片，请重新搜索后提交。');
        return json(201, withViewer(key => store.create(movie, nickname, note, key)));
      }
      const item = path.match(/^\/api\/requests\/(\d{1,12})$/);
      if (item && method === 'GET') return json(200, store.detail(Number(item[1]), viewer));
      const reaction = path.match(/^\/api\/requests\/(\d{1,12})\/(support|nudge)$/);
      if (reaction && method === 'POST') {
        const id = Number(reaction[1]), action = reaction[2];
        limit(`${action}:${ip}`, 40, 10 * 60000); await jsonBody(req);
        return json(200, withViewer(key => action === 'nudge' ? store.nudge(id, key) : store.support(id, key)));
      }
      const update = path.match(/^\/api\/admin\/requests\/(\d{1,12})$/);
      if (update && method === 'PATCH') {
        if (!admin) throw new AppError(401, '请先登录管理员账户。');
        const b = await jsonBody(req);
        if (typeof b.status !== 'string' || !Number.isSafeInteger(b.version)) throw new AppError(400, '缺少有效的状态或版本信息。');
        return json(200, store.update(Number(update[1]), b.status, text(b.message, 240, '处理说明'), b.version));
      }
      throw new AppError(404, '接口不存在。');
    } catch (error) {
      const known = error instanceof AppError;
      if (!known) console.error('请求处理失败：', error.message);
      if (!res.destroyed && !res.headersSent) json(known ? error.status : 500, { error: known ? error.message : '服务暂时无法处理请求。', ...(known ? error.details : {}) });
    }
  });
}
