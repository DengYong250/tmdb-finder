import { createClient } from '@libsql/client/web';

// Both Vercel Functions and the migration CLI use an HTTPS client, never a file in /tmp.
export function connectTurso(env) {
  let u;
  try {
    u = new URL(env.TURSO_DATABASE_URL);
  } catch {
    /* validated below */
  }
  if (
    !u ||
    !['https:', 'libsql:'].includes(u.protocol) ||
    !u.hostname ||
    u.username ||
    u.password ||
    u.search ||
    u.hash ||
    !env.TURSO_AUTH_TOKEN
  ) {
    throw new Error('请设置 TURSO_DATABASE_URL（libsql:// 或 https://）及 TURSO_AUTH_TOKEN。');
  }
  return createClient({
    url: `https://${u.host}${u.pathname}`,
    authToken: env.TURSO_AUTH_TOKEN,
    intMode: 'number',
  });
}
