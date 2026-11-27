import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { securityHeaders } from '../../lib/api.mjs';

// Build from this file's location (works from the repository root or Pages' monorepo root).
// Only regular files under public/ are deployable: never follow links or copy dotfiles.
const src = fileURLToPath(new URL('../../public', import.meta.url));
const dist = fileURLToPath(new URL('./dist', import.meta.url));
function copyDir(from, to) {
  mkdirSync(to, { recursive: true });
  for (const file of readdirSync(from, { withFileTypes: true })) {
    if (file.name.startsWith('.')) continue;
    const input = join(from, file.name),
      output = join(to, file.name);
    if (file.isDirectory()) copyDir(input, output);
    else if (file.isFile()) writeFileSync(output, readFileSync(input));
  }
}
rmSync(dist, { recursive: true, force: true });
copyDir(src, dist);
writeFileSync(
  join(dist, '_headers'),
  '/*\n' +
    Object.entries(securityHeaders)
      .map(([k, v]) => `  ${k}: ${v}`)
      .join('\n') +
    '\n',
);
// Only the two entry pages and /api/* invoke Functions. Other assets are served directly by Pages.
writeFileSync(
  join(dist, '_routes.json'),
  JSON.stringify({ version: 1, include: ['/', '/admin', '/admin/', '/api/*'], exclude: [] }) + '\n',
);
console.log('Pages 静态文件已生成：platforms/pages/dist。');
