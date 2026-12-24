import "@tanstack/react-start/server-only";
import type { Db } from "mongodb";

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
}

const memoryBuckets = new Map<string, { count: number; resetAt: number }>();

export function extractClientIp(headers: Headers): string {
  const forwarded = headers.get("x-forwarded-for");
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim();
    if (first) return first;
  }
  const realIp = headers.get("x-real-ip")?.trim();
  if (realIp) return realIp;
  return "unknown";
}

export async function checkRateLimit(
  key: string,
  limit: number,
  windowMs: number,
  db?: Db,
): Promise<RateLimitResult> {
  const now = Date.now();

  if (db) {
    try {
      const col = db.collection("rate_limits");
      const existing = await col.findOne<{ count: number; expiresAt: Date }>({ key });
      if (!existing || existing.expiresAt.getTime() <= now) {
        const expiresAt = new Date(now + windowMs);
        await col.updateOne({ key }, { $set: { key, count: 1, expiresAt } }, { upsert: true });
        return {
          allowed: true,
          remaining: Math.max(limit - 1, 0),
          retryAfterSeconds: Math.ceil(windowMs / 1000),
        };
      }

      const updated = await col.findOneAndUpdate(
        { key },
        { $inc: { count: 1 } },
        { returnDocument: "after" },
      );
      const count = (updated as { count?: number } | null)?.count ?? existing.count + 1;
      const retryAfterSeconds = Math.max(Math.ceil((existing.expiresAt.getTime() - now) / 1000), 1);
      return {
        allowed: count <= limit,
        remaining: Math.max(limit - count, 0),
        retryAfterSeconds,
      };
    } catch {
      // Fall back to in-memory bucket if DB rate limit update fails transiently.
    }
  }

  const bucket = memoryBuckets.get(key);
  if (!bucket || bucket.resetAt <= now) {
    memoryBuckets.set(key, { count: 1, resetAt: now + windowMs });
    return {
      allowed: true,
      remaining: Math.max(limit - 1, 0),
      retryAfterSeconds: Math.ceil(windowMs / 1000),
    };
  }

  bucket.count += 1;
  return {
    allowed: bucket.count <= limit,
    remaining: Math.max(limit - bucket.count, 0),
    retryAfterSeconds: Math.max(Math.ceil((bucket.resetAt - now) / 1000), 1),
  };
}
