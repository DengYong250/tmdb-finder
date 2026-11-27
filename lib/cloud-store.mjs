import { createRepository } from './repository.mjs';

export function d1Store(binding) {
  if (!binding?.batch) throw new Error('Missing D1 binding DB');
  return createRepository(async (statements) => {
    const db = binding.withSession?.('first-primary') ?? binding;
    const replies = await db.batch(
      statements.map(({ sql, args }) => (args.length ? db.prepare(sql).bind(...args) : db.prepare(sql))),
    );
    return replies.map((r) => r.results);
  });
}

export function libsqlStore(client) {
  return createRepository(async (statements, primary) => {
    const results = await client.batch(statements, primary ? 'write' : 'read');
    return results.map((r) => r.rows.map((row) => Object.fromEntries(r.columns.map((c) => [c, row[c]]))));
  });
}
