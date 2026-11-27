import { createServer } from 'node:http';
import { isIP } from 'node:net';
import { Readable } from 'node:stream';
import { readdirSync, readFileSync } from 'node:fs';
import { join, extname } from 'node:path';
import { createApi, securityHeaders, json } from './api.mjs';

const types = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
};
function assets(dir, production) {
  const files = new Map();
  function scan(root, prefix) {
    for (const ent of readdirSync(root, { withFileTypes: true })) {
      const name = `${prefix}/${ent.name}`,
        file = join(root, ent.name);
      if (ent.isDirectory()) scan(file, name);
      else if (ent.isFile() && types[extname(file)])
        files.set(name, { file, type: types[extname(file)], bytes: production ? readFileSync(file) : null });
    }
  }
  scan(dir, '');
  return files;
}
// Only this preview/Docker bridge listens on a port. Cloud entry points call createApi directly.
export function createApp({
  store,
  search,
  password,
  production = false,
  publicOrigin,
  trustedProxy,
  publicDir,
}) {
  const files = assets(publicDir, production),
    api = createApi({ store, search, password, production, publicOrigin });
  return createServer({ requestTimeout: 15000, headersTimeout: 12000 }, async (req, res) => {
    let reply;
    try {
      const url = new URL(`http://${req.headers.host || 'localhost'}`);
      const target = new URL(req.url, url);
      if (target.origin !== url.origin) reply = json(400, { error: '请求地址无效。' });
      else if (!target.pathname.startsWith('/api/')) {
        const f = files.get(
          { '/': '/index.html', '/admin': '/admin.html', '/admin/': '/admin.html' }[target.pathname] ||
            target.pathname,
        );
        if (f && ['GET', 'HEAD'].includes(req.method)) {
          const bytes = f.bytes ?? readFileSync(f.file);
          res.writeHead(200, {
            ...securityHeaders,
            'Cache-Control': 'no-store',
            'Content-Type': f.type,
            'Content-Length': bytes.length,
          });
          res.end(req.method === 'HEAD' ? undefined : bytes);
          return;
        }
        reply = json(404, { error: '没有这个页面。' });
      } else {
        const peer = (req.socket.remoteAddress || '').replace(/^::ffff:/, ''),
          real = req.headers['x-real-ip'];
        const ip =
          trustedProxy &&
          peer === trustedProxy.replace(/^::ffff:/, '') &&
          typeof real === 'string' &&
          isIP(real)
            ? real
            : peer;
        const init = { method: req.method, headers: req.headers };
        if (!['GET', 'HEAD'].includes(req.method)) {
          init.body = Readable.toWeb(req);
          init.duplex = 'half';
        }
        reply = await api(new Request(target, init), { ip });
      }
    } catch {
      reply = json(400, { error: '请求格式无效。' });
    }
    if (!res.destroyed) {
      res.writeHead(reply.status, Object.fromEntries(reply.headers));
      res.end(Buffer.from(await reply.arrayBuffer()));
    }
  });
}
