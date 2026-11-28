export interface RateLimiter {
  take(key: string, limit: number, windowMs: number): Promise<{ allowed: boolean; remaining: number }>;
}

/** Conservative in-process limiter used when Redis is unavailable */
export class MemoryRateLimiter implements RateLimiter {
  private buckets = new Map<string, { count: number; resetAt: number }>();

  async take(key: string, limit: number, windowMs: number) {
    const now = Date.now();
    const bucket = this.buckets.get(key);
    if (!bucket || bucket.resetAt <= now) {
      this.buckets.set(key, { count: 1, resetAt: now + windowMs });
      return { allowed: true, remaining: limit - 1 };
    }
    if (bucket.count >= limit) {
      return { allowed: false, remaining: 0 };
    }
    bucket.count += 1;
    return { allowed: true, remaining: limit - bucket.count };
  }
}
