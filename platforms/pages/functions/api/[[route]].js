import { cloudApi } from '../../../../lib/cloud-app.mjs';
import { d1Store } from '../../../../lib/cloud-store.mjs';

export function onRequest({ request, env }) {
  return cloudApi(request, env, () => d1Store(env.DB), {
    ip: request.headers.get('CF-Connecting-IP') || 'unknown',
  });
}
