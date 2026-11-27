import { cloudApi } from './cloud-app.mjs';
import { libsqlStore } from './cloud-store.mjs';
import { connectTurso } from './turso.mjs';
import { json } from './api.mjs';

export function vercelHandler(env, open) {
  // Reuse only the SDK client on a warm instance. SQL remains authoritative even on a fresh instance.
  let shared;
  const store = open ?? (() => (shared ??= libsqlStore(connectTurso(env))));
  return async (request) => {
    const url = new URL(request.url);
    let pathname = url.pathname;
    // Vercel may expose the public URL or the rewritten function URL; preserve q, status, page, etc. in either case.
    if (pathname === '/api/gateway' || pathname === '/api/gateway.js') {
      const routes = url.searchParams.getAll('__route');
      if (routes.length !== 1 || !/^[-\w]+(?:\/[-\w]+)*$/.test(routes[0]))
        return json(404, { error: '接口不存在。' });
      pathname = '/api/' + routes[0];
    }
    const ip = request.headers.get('x-vercel-forwarded-for')?.split(',')[0].trim() || 'unknown';
    return cloudApi(request, env, store, { ip, pathname });
  };
}
