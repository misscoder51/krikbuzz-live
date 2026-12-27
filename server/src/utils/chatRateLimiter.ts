export const CHAT_RATE_LIMIT_MAX_MESSAGES = 5;
export const CHAT_RATE_LIMIT_WINDOW_MS = 10_000;

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
}

/**
 * Process-local sliding-window rate limiter keyed strictly by authenticated userId.
 *
 * Limit: max 5 messages per rolling 10-second window per user (NOT per IP).
 * Because Node.js runs synchronously inside `consume()`, concurrent HTTP requests
 * cannot race past the quota check.
 *
 * Limitation: Single-instance memory only; horizontal multi-replica scaling would
 * require a shared store such as Redis in a later optional phase.
 */
export class SlidingWindowRateLimiter {
  private readonly maxRequests: number;
  private readonly windowMs: number;
  private readonly buckets = new Map<string, number[]>();
  private opsSincePrune = 0;

  constructor(
    maxRequests: number = CHAT_RATE_LIMIT_MAX_MESSAGES,
    windowMs: number = CHAT_RATE_LIMIT_WINDOW_MS
  ) {
    this.maxRequests = maxRequests;
    this.windowMs = windowMs;
  }

  public consume(userId: string, now: number = Date.now()): RateLimitResult {
    const windowStart = now - this.windowMs;
    const existing = this.buckets.get(userId) ?? [];
    const recent = existing.filter((timestamp) => timestamp > windowStart);

    if (recent.length >= this.maxRequests) {
      // Oldest active timestamp determines when the next slot opens.
      const oldest = recent[0];
      const retryAfterMs = Math.max(1, oldest + this.windowMs - now);
      this.buckets.set(userId, recent);
      this.maybePrune(now);
      return {
        allowed: false,
        remaining: 0,
        retryAfterSeconds: Math.ceil(retryAfterMs / 1000)
      };
    }

    recent.push(now);
    this.buckets.set(userId, recent);
    this.maybePrune(now);

    return {
      allowed: true,
      remaining: this.maxRequests - recent.length,
      retryAfterSeconds: 0
    };
  }

  public pruneExpired(now: number = Date.now()): number {
    const windowStart = now - this.windowMs;
    let removed = 0;

    for (const [userId, timestamps] of this.buckets.entries()) {
      const recent = timestamps.filter((ts) => ts > windowStart);
      if (recent.length === 0) {
        this.buckets.delete(userId);
        removed += 1;
      } else if (recent.length !== timestamps.length) {
        this.buckets.set(userId, recent);
      }
    }

    return removed;
  }

  public getTrackedUserCount(): number {
    return this.buckets.size;
  }

  public reset(): void {
    this.buckets.clear();
    this.opsSincePrune = 0;
  }

  private maybePrune(now: number): void {
    this.opsSincePrune += 1;
    if (this.opsSincePrune >= 200 || this.buckets.size > 1000) {
      this.opsSincePrune = 0;
      this.pruneExpired(now);
    }
  }
}

export const chatRateLimiter = new SlidingWindowRateLimiter();
