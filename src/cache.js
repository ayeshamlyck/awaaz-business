// Redis cache for the dashboard summary. Keys are tenant-scoped. If Redis is down we silently use MongoDB.
import Redis from 'ioredis';
const redis = new Redis(process.env.REDIS_URL || 'redis://127.0.0.1:6379', { lazyConnect: true, maxRetriesPerRequest: 1, enableOfflineQueue: false, retryStrategy: n => Math.min(n * 1000, 10000) });
redis.on('error', () => {});
redis.connect().catch(() => {});
const key = tenantId => `dash:${tenantId}`;
const ms = t0 => Math.round((performance.now() - t0) * 100) / 100;
export async function invalidate(tenantId) { try { await redis.del(key(tenantId)); } catch { /* Redis down: nothing cached anyway */ } }
export async function dashboard(tenantId, compute) {
  const t0 = performance.now();
  try { const hit = await redis.get(key(tenantId)); if (hit) return { ...JSON.parse(hit), cache: 'hit', ms: ms(t0) }; } catch { /* fall through to MongoDB */ }
  const data = await compute();
  let cache = 'miss';
  try { await redis.set(key(tenantId), JSON.stringify(data), 'EX', 60); } catch { cache = 'bypass (redis down)'; }
  return { ...data, cache, ms: ms(t0) };
}
export const closeCache = () => redis.disconnect();
