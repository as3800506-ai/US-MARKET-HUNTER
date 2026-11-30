// Bounded process-local cache; failed loads never replace data or become hits.
const entries = new Map();
const pending = new Map();
const maxEntries = 512;
export async function cached(key, ttl, load) {
  const hit = entries.get(key);
  if (hit && Date.now() < hit.expires) return hit.value;
  entries.delete(key);
  if (pending.has(key)) return pending.get(key);
  if (pending.size >= maxEntries) throw new Error('درخواست‌های هم‌زمان بیش از حد مجاز است');
  const task = Promise.resolve().then(load).then(value => {
    entries.set(key, { value, expires: Date.now() + ttl });
    if (entries.size > maxEntries) entries.delete(entries.keys().next().value);
    return value;
  });
  pending.set(key, task);
  try { return await task; } finally { pending.delete(key); }
}
