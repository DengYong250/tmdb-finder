import { createApi, json } from './api.mjs';
import { createSearch } from './search.mjs';

export async function cloudApi(req, env, openStore, { ip, pathname, fetcher } = {}) {
  const url = new URL(req.url);
  const local =
    env.LOCAL_PREVIEW === '1' &&
    url.protocol === 'http:' &&
    ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
  const token = (env.TMDB_READ_TOKEN || '').trim(),
    apiKey = (env.TMDB_API_KEY || '').trim();
  if (!local && !token && !apiKey)
    return json(503, { error: '请在平台设置 TMDB_READ_TOKEN 或 TMDB_API_KEY。' });
  let publicOrigin;
  if (env.PUBLIC_ORIGIN) {
    try {
      const u = new URL(env.PUBLIC_ORIGIN);
      if (
        (!local && u.protocol !== 'https:') ||
        !['http:', 'https:'].includes(u.protocol) ||
        u.pathname !== '/' ||
        u.username ||
        u.password ||
        u.search ||
        u.hash
      )
        throw new Error();
      publicOrigin = u.origin;
    } catch {
      return json(503, { error: 'PUBLIC_ORIGIN 配置无效，应为站点的 HTTPS 来源。' });
    }
  }
  try {
    const store = openStore();
    // No request-owned I/O promises shared across Worker invocations. SQL holds all durable state.
    const search = createSearch({ token, apiKey, allowSamples: local, fetcher });
    return await createApi({
      store,
      search,
      production: !local,
      publicOrigin,
      password: env.ADMIN_PASSWORD || '123456',
    })(req, { ip, pathname });
  } catch {
    return json(503, { error: '请检查云数据库绑定、连接凭据和迁移状态。' });
  }
}
