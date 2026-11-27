import { cloudApi } from '../lib/cloud-app.mjs';
import { d1Store } from '../lib/cloud-store.mjs';
import { securityHeaders } from '../lib/api.mjs';

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname.startsWith('/api/'))
      return cloudApi(request, env, () => d1Store(env.DB), {
        ip: request.headers.get('CF-Connecting-IP') || 'unknown',
      });
    if (url.pathname === '/') url.pathname = '/index.html';
    if (url.pathname === '/admin' || url.pathname === '/admin/') url.pathname = '/admin.html';
    const asset = await env.ASSETS.fetch(new Request(url, request));
    const response = new Response(asset.body, asset);
    for (const [name, value] of Object.entries(securityHeaders)) response.headers.set(name, value);
    return response;
  },
};
