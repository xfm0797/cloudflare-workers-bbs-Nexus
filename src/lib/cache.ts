/**
 * 进程内短 TTL 缓存（面向 Workers Free 套餐的轻量优化）
 *
 * - 命中时零 D1 读取；同一 key 的并发未命中只触发一次加载
 * - 只在当前 isolate 生效，适合设置、统计、热门标签等读多写少的数据
 * - 只做短 TTL 容忍短暂不一致，写操作可调用 invalidateMemo 主动失效本 isolate
 */
interface CacheEntry {
  value: unknown;
  expires: number;
  pending?: Promise<unknown>;
}

const store = new Map<string, CacheEntry>();
const MAX_ENTRIES = 500;

export async function memo<T>(key: string, ttlMs: number, loader: () => Promise<T>): Promise<T> {
  const now = Date.now();
  const hit = store.get(key);
  if (hit) {
    if (hit.pending) return hit.pending as Promise<T>;
    if (hit.expires > now) return hit.value as T;
    store.delete(key);
  }

  if (store.size >= MAX_ENTRIES) {
    for (const [k, v] of store) {
      if (!v.pending && v.expires <= now) store.delete(k);
    }
    if (store.size >= MAX_ENTRIES) {
      const oldest = store.keys().next().value;
      if (oldest !== undefined) store.delete(oldest);
    }
  }

  const pending = loader().then(
    (value) => {
      if (store.get(key)?.pending === pending) {
        store.set(key, { value, expires: Date.now() + ttlMs });
      }
      return value;
    },
    (err) => {
      if (store.get(key)?.pending === pending) store.delete(key);
      throw err;
    },
  );
  store.set(key, { value: undefined, expires: 0, pending });
  return pending;
}

export function invalidateMemo(prefix: string): void {
  for (const key of store.keys()) {
    if (key.startsWith(prefix)) store.delete(key);
  }
}
