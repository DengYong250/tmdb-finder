import { readFileSync, watchFile, unwatchFile } from 'node:fs';
import { parseEnv } from 'node:util';
import { createSearch } from './search.mjs';

// Only these two local settings are reloadable. Never reconfigure the listener, users or DB on a file change.
export function createCatalogRuntime(config, file, inherited) {
  let token = config.tmdbToken, apiKey = config.tmdbApiKey;
  const build = () => createSearch({ token, apiKey, allowSamples: config.allowSamples });
  let current = build();
  function reload() {
    let env;
    try { env = parseEnv(readFileSync(file, 'utf8')); }
    catch (err) { if (err.code !== 'ENOENT') return; env = {}; }
    const nextToken = (inherited.token ?? env.TMDB_READ_TOKEN ?? '').trim();
    const nextKey = (inherited.apiKey ?? env.TMDB_API_KEY ?? '').trim();
    if (nextToken === token && nextKey === apiKey) return;
    token = nextToken; apiKey = nextKey; current = build();
  }
  if (config.allowSamples) watchFile(file, { persistent: false, interval: 900 }, reload);
  return { get mode() { return current.mode; }, query: q => current.query(q), resolve: key => current.resolve(key), knownLegacy: key => current.knownLegacy(key),
    close() { if (config.allowSamples) unwatchFile(file, reload); } };
}
