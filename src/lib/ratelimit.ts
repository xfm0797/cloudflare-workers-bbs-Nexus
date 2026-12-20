import type { Env } from '../env';
import { rateLimit } from './utils';

/**
 * 跨 isolate 的固定窗口限流（D1 持久化）。
 *
 * 登录 / 注册防爆破不能用 isolate 内存桶：Worker 扩容、冷启动或请求落到
 * 不同 isolate 时计数各自独立，攻击者很容易绕过。这里用单条 UPSERT 原子
 * 自增，所有 isolate 共享同一份计数。仅在 D1 异常时回退内存桶。
 */
export async function durableRateLimit(
  env: Env,
  key: string,
  limit: number,
  windowMs: number,
): Promise<{ ok: boolean; retryAfter: number }> {
  const now = Date.now();
  const resetAt = now + windowMs;

  try {
    const row = await env.DB.prepare(
      `INSERT INTO rate_limits (key, count, reset_at) VALUES (?1, 1, ?2)
       ON CONFLICT(key) DO UPDATE SET
         count = CASE WHEN rate_limits.reset_at <= ?3 THEN 1 ELSE rate_limits.count + 1 END,
         reset_at = CASE WHEN rate_limits.reset_at <= ?3 THEN ?2 ELSE rate_limits.reset_at END
       RETURNING count, reset_at`,
    )
      .bind(key, resetAt, now)
      .first<{ count: number; reset_at: number }>();

    const count = row?.count ?? 1;
    const reset = row?.reset_at ?? resetAt;

    await maybeCleanup(env, now);

    if (count > limit) {
      return { ok: false, retryAfter: Math.max(1, Math.ceil((reset - now) / 1000)) };
    }
    return { ok: true, retryAfter: 0 };
  } catch {
    // 限流表不可用时不能让登录入口整体报错，退回 isolate 内存桶兜底
    return rateLimit(`d1-fallback:${key}`, limit, windowMs);
  }
}

let lastCleanupAt = 0;

/** 每个 isolate 最多每 10 分钟清理一次过期计数，避免表无限增长 */
async function maybeCleanup(env: Env, now: number): Promise<void> {
  if (now - lastCleanupAt < 600_000) return;
  lastCleanupAt = now;
  try {
    await env.DB.prepare('DELETE FROM rate_limits WHERE reset_at <= ?').bind(now - 60_000).run();
  } catch {
    // 清理失败不影响限流判定
  }
}
