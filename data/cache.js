let database;
function open() {
  return database ??= new Promise((resolve, reject) => {
    const req = indexedDB.open('market-data', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('responses');
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  }).catch(error => { database = undefined; throw error; });
}
async function store(mode, action) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('responses', mode);
    const req = action(tx.objectStore('responses'));
    tx.oncomplete = () => resolve(req.result);
    tx.onabort = () => reject(tx.error);
  });
}
const pending = new Map();
export async function cached(key, ttl, load) {
  if (pending.has(key)) return pending.get(key);
  const task = (async () => {
    const hit = await store('readonly', s => s.get(key)).catch(() => null);
    if (hit && Date.now() - hit.time < ttl) return hit.value;
    const value = await load();
    await store('readwrite', s => s.put({ time: Date.now(), value }, key)).catch(() => {});
    return value;
  })();
  pending.set(key, task);
  try { return await task; } finally { pending.delete(key); }
}
