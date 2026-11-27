import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { join, resolve } from 'node:path';
import { isIP } from 'node:net';

export function readConfig(root, env = process.env) {
  const production = env.NODE_ENV === 'production';
  const host = env.HOST || (production ? '0.0.0.0' : '127.0.0.1');
  const loopback = ['127.0.0.1', '::1', 'localhost'].includes(host);
  const port = Number(env.PORT || 3210);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORT 必须在 1–65535 之间。');
  let password = env.ADMIN_PASSWORD;
  let passwordFile;
  if (!password) {
    if (production || !loopback) throw new Error('对外提供服务前必须设置 ADMIN_PASSWORD（至少 12 个字符）。');
    const local = join(root, '.local');
    mkdirSync(local, { recursive: true, mode: 0o700 });
    passwordFile = join(local, 'admin-password.txt');
    if (!existsSync(passwordFile)) writeFileSync(passwordFile, randomBytes(18).toString('base64url') + '\n', { flag: 'wx', mode: 0o600 });
    password = readFileSync(passwordFile, 'utf8').trim();
  }
  // Only the private password file of a direct local preview can use a shorter password.
  const minLength = passwordFile && !env.PUBLIC_ORIGIN && !env.TRUSTED_PROXY_IP ? 6 : 12;
  if (password.length < minLength || password.length > 256) throw new Error(`管理员密码长度必须在 ${minLength}–256 个字符之间。`);
  const dir = resolve(root, env.DATA_DIR || 'data');
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const demo = env.DEMO_DATA === undefined ? !production && loopback : env.DEMO_DATA === 'true';
  let publicOrigin;
  if (env.PUBLIC_ORIGIN) {
    let u; try { u = new URL(env.PUBLIC_ORIGIN); } catch { /* invalid setting */ }
    if (!u || !['https:', 'http:'].includes(u.protocol) || (production && u.protocol !== 'https:') || u.username || u.password || u.pathname !== '/' || u.search || u.hash) throw new Error('PUBLIC_ORIGIN 必须是站点的完整来源，不含路径；生产环境必须使用 HTTPS。');
    publicOrigin = u.origin;
  }
  const trustedProxy = env.TRUSTED_PROXY_IP || '';
  if (trustedProxy && !isIP(trustedProxy)) throw new Error('TRUSTED_PROXY_IP 必须是可信反向代理的单个 IP 地址。');
  const tmdbToken = (env.TMDB_READ_TOKEN || '').trim(), tmdbApiKey = (env.TMDB_API_KEY || '').trim();
  if ((production || !loopback) && !tmdbToken && !tmdbApiKey) throw new Error('对外提供实时搜索前，请配置 TMDB_READ_TOKEN 或 TMDB_API_KEY。');
  const allowSamples = !production && loopback;
  return { host, port, password, passwordFile, production, demo, publicOrigin, trustedProxy, tmdbToken, tmdbApiKey, allowSamples, dbPath: join(dir, demo ? 'preview.sqlite' : 'requests.sqlite') };
}
