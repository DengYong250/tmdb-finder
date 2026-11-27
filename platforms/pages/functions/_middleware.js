import plaza from '../../../public/index.html';
import admin from '../../../public/admin.html';
import { securityHeaders } from '../../../lib/api.mjs';

// Serve both clean URLs identically in Pages production and wrangler pages dev.
// Wrangler bundles these small HTML files as text modules; all JS/CSS/images remain static assets.
export function onRequest(context) {
  const { request } = context;
  const path = new URL(request.url).pathname;
  const html = path === '/' ? plaza : path === '/admin' || path === '/admin/' ? admin : null;
  if (html === null) return context.next();
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return new Response(null, { status: 405, headers: { ...securityHeaders, Allow: 'GET, HEAD' } });
  }
  return new Response(request.method === 'HEAD' ? null : html, {
    headers: { ...securityHeaders, 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' },
  });
}
