// Shared by the browser and the service: the status vocabulary has one source.
export const STATUSES = Object.freeze({ pending: '待处理', completed: '已完成', discarded: '已丢弃' });
export const isPending = status => status === 'pending';
export const KINDS = Object.freeze({ movie: '电影', series: '剧集' });

// TMDB has separate numeric namespaces for films and shows. Request IDs are local and unrelated.
export function parseMovieKey(value) {
  const match = typeof value === 'string' && /^(movie|tv):([1-9]\d{0,9})$/.exec(value);
  return match ? { type: match[1], id: Number(match[2]) } : null;
}
