import { HttpError } from './auth';

const buckets = new Map<string, number[]>();

/**
 * 内存滑动窗口用户级频次限流（防批量扒取公海数据/滥用导表与查重接口）。
 * 多实例 Serverless 生产环境可平滑替换为 Upstash Redis / Vercel Firewall Rate Limit。
 */
export function checkRateLimit(
  key: string,
  maxRequests = Number(process.env.POOL_RATE_LIMIT_MAX || 60),
  windowMs = 60_000,
): void {
  const now = Date.now();
  const cutoff = now - windowMs;
  const arr = (buckets.get(key) ?? []).filter((ts) => ts > cutoff);
  if (arr.length >= maxRequests) {
    throw new HttpError(429, 'RATE_LIMITED', '请求过于频繁，请稍后再试');
  }
  arr.push(now);
  buckets.set(key, arr);

  // 防止长时间运行后 Map 无限膨胀
  if (buckets.size > 5000) {
    for (const [k, v] of buckets.entries()) {
      if (v.length === 0 || v[v.length - 1] <= cutoff) {
        buckets.delete(k);
      }
    }
  }
}
