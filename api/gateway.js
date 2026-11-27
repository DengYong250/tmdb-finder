import { vercelHandler } from '../lib/vercel-app.mjs';

// Vercel's native Web Handler export; all public API routes point here, no app.listen() or writable disk.
export default { fetch: vercelHandler(process.env) };
