export class AppError extends Error {
  constructor(status, message, details = {}) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

export function text(value, limit, field) {
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string' || [...value.trim()].length > limit) throw new AppError(400, `${field}不能超过 ${limit} 个字符。`);
  return value.trim();
}

// Oldest entries are evicted; an expired query or login session can never be used.
export class TimedMap {
  #map = new Map();
  constructor(limit) { this.limit = limit; }
  get(key) {
    const entry = this.#map.get(key);
    if (!entry || entry.until <= Date.now()) { this.#map.delete(key); return undefined; }
    return entry.value;
  }
  set(key, value, ttl) {
    this.#map.delete(key);
    if (this.#map.size >= this.limit) this.#map.delete(this.#map.keys().next().value);
    this.#map.set(key, { value, until: Date.now() + ttl });
  }
  delete(key) { this.#map.delete(key); }
}
