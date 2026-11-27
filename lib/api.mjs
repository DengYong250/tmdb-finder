import { parseMovieKey } from '../public/domain.js';
import { AppError, text } from './shared.mjs';

// This module runs unmodified in workerd, Vercel Functions, and the local Node HTTP bridge.
export const securityHeaders = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Content-Security-Policy':
    "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' https://image.tmdb.org; connect-src 'self'; font-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'; object-src 'none'",
};
export const json = (status, value, extra = {}) =>
  Response.json(value, { status, headers: { ...securityHeaders, 'Cache-Control': 'no-store', ...extra } });
const encoder = new TextEncoder(),
  hex = (bytes) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
const hash = async (value) => hex(new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(value))));
const random = (n) => hex(crypto.getRandomValues(new Uint8Array(n)));
const ttl = 8 * 3600000;
async function matches(password, input) {
  if (typeof input !== 'string') return false;
  // Native constant-time MAC verification over the unmodified password bytes, including significant spaces.
  const key = await crypto.subtle.generateKey({ name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
  const tag = await crypto.subtle.sign('HMAC', key, encoder.encode(password));
  return crypto.subtle.verify('HMAC', key, tag, encoder.encode(input));
}
async function body(req, limit = 8192) {
  if (!/^application\/json(?:\s*;|$)/i.test(req.headers.get('content-type') || ''))
    throw new AppError(415, '请求必须为 JSON 格式。');
  const reader = req.body?.getReader(),
    chunks = [];
  let size = 0;
  if (reader)
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > limit) {
          void reader.cancel().catch(() => {});
          throw new AppError(413, '提交内容过长。');
        }
        chunks.push(value);
      }
    } finally {
      reader.releaseLock();
    }
  const bytes = new Uint8Array(size);
  let pos = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, pos);
    pos += chunk.length;
  }
  try {
    const b = JSON.parse(new TextDecoder().decode(bytes));
    if (!b || typeof b !== 'object' || Array.isArray(b)) throw new Error();
    return b;
  } catch {
    throw new AppError(400, '提交内容格式不正确。');
  }
}
export function createApi({ store, search, password = '123456', production = true, publicOrigin }) {
  const adminKey = production ? '__Host-yingdan_admin' : 'yingdan_admin',
    visitorKey = production ? '__Host-yingdan_viewer' : 'yingdan_viewer';
  const cookie = (name, value, age) =>
    `${name}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${age}${production ? '; Secure' : ''}`;
  // Changing the deployment password also invalidates every old session without storing the password in SQL.
  const sessionKey = (token) => hash(JSON.stringify(['admin-session', password, token]));
  return async function handle(req, { ip = 'unknown', pathname } = {}) {
    try {
      const url = new URL(req.url),
        path = pathname ?? url.pathname,
        method = req.method;
      if (!['GET', 'HEAD'].includes(method)) {
        const origin = req.headers.get('origin'),
          expected = publicOrigin || `${production ? 'https:' : url.protocol}//${url.host}`;
        if (req.headers.get('sec-fetch-site') === 'cross-site' || (origin && origin !== expected))
          throw new AppError(403, '请在本站页面进行此操作。');
      }
      const cookies = (req.headers.get('cookie') || '').split(/;\s*/);
      const get = (name) => cookies.find((c) => c.startsWith(name + '='))?.slice(name.length + 1) || '';
      const raw = get(adminKey),
        token = /^[a-f0-9]{64}$/.test(raw) ? await sessionKey(raw) : '';
      const authenticated = async () => Boolean(token && (await store.session(token)));
      const rawViewer = get(visitorKey),
        viewer = /^[a-f0-9]{48}$/.test(rawViewer) ? await hash(rawViewer) : '';
      const budget = async (scope, max, ms) => {
        const bucket = await hash(JSON.stringify([scope, ip]));
        await store.hit(bucket, max, ms);
        return bucket;
      };
      const react = async (code, write) => {
        if (viewer) return json(code, await write(viewer));
        const id = random(24),
          result = await write(await hash(id));
        return json(code, result, { 'Set-Cookie': cookie(visitorKey, id, 15552000) });
      };
      if (path === '/api/health' && method === 'GET') {
        if (!(await store.health())) throw new AppError(503, '数据库尚未初始化，请执行数据库迁移。');
        return json(200, { ok: true });
      }
      if (path === '/api/catalog' && method === 'GET')
        return json(200, { provider: 'tmdb', mode: search.mode });
      if (path === '/api/admin/session' && method === 'GET')
        return json(200, { authenticated: await authenticated() });
      if (path === '/api/admin/login' && method === 'POST') {
        const bucket = await budget('login', 8, 15 * 60000),
          { password: input } = await body(req, Math.max(8192, 128 + 6 * password.length));
        if (!(await matches(password, input))) throw new AppError(401, '管理员密码不正确。');
        const value = random(32);
        await store.signIn(token, await sessionKey(value), Date.now() + ttl, bucket);
        return json(200, { authenticated: true }, { 'Set-Cookie': cookie(adminKey, value, ttl / 1000) });
      }
      if (path === '/api/admin/logout' && method === 'POST') {
        await body(req);
        if (token) await store.signOut(token);
        return json(200, { authenticated: false }, { 'Set-Cookie': cookie(adminKey, '', 0) });
      }
      if (path === '/api/search' && method === 'GET') {
        const q = text(url.searchParams.get('q'), 2048, '搜索词');
        if (!q) throw new AppError(400, '请输入片名或 TMDB 影片链接。');
        await budget('search', 90, 60000);
        const result = await search.query(q);
        return json(200, { ...result, items: await store.annotate(result.items, search.knownLegacy) });
      }
      if (path === '/api/requests' && method === 'GET') {
        const get = (k) => url.searchParams.get(k) || '';
        return json(
          200,
          await store.list(
            {
              q: text(get('q'), 120, '片名'),
              kind: get('kind'),
              status: get('status'),
              sort: get('sort') || 'newest',
              page: Number(get('page') || 1),
            },
            viewer,
          ),
        );
      }
      if (path === '/api/requests' && method === 'POST') {
        await budget('submit', 16, 10 * 60000);
        const b = await body(req);
        if (!parseMovieKey(b.movieKey)) throw new AppError(400, '请选择 TMDB 搜索结果中的电影或剧集。');
        const nickname = text(b.nickname, 24, '昵称') || '匿名影迷',
          note = text(b.note, 240, '求片备注'),
          movie = await search.resolve(b.movieKey);
        if (!movie) throw new AppError(400, '未能确认影片，请重新搜索后提交。');
        return await react(201, (key) => store.create(movie, nickname, note, key));
      }
      const item = path.match(/^\/api\/requests\/(\d{1,12})$/);
      if (item && method === 'GET') return json(200, await store.detail(Number(item[1]), viewer));
      const reaction = path.match(/^\/api\/requests\/(\d{1,12})\/(support|nudge)$/);
      if (reaction && method === 'POST') {
        const [, id, action] = reaction;
        await budget(action, 40, 60000);
        await body(req);
        return await react(200, (key) => store[action](Number(id), key));
      }
      const update = path.match(/^\/api\/admin\/requests\/(\d{1,12})$/);
      if (update && method === 'PATCH') {
        if (!(await authenticated())) throw new AppError(401, '请先登录管理员账户。');
        const b = await body(req);
        if (typeof b.status !== 'string' || !Number.isSafeInteger(b.version))
          throw new AppError(400, '缺少有效的状态或版本信息。');
        return json(
          200,
          await store.update(Number(update[1]), b.status, text(b.message, 240, '处理说明'), b.version),
        );
      }
      throw new AppError(404, '接口不存在。');
    } catch (err) {
      if (err instanceof AppError) return json(err.status, { error: err.message, ...err.details });
      // Provider errors can include connection strings, query arguments or auth headers. Never forward them.
      return json(503, { error: '服务暂时不可用，请检查数据库连接和迁移状态。' });
    }
  };
}
