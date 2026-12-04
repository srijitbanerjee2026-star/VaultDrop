import type { NextFunction, Request, Response } from 'express';
import { errors } from '../lib/errors.js';

/**
 * Minimal fixed-window limiter kept in process memory. Suitable for a single backend instance;
 * running several instances behind a load balancer would need a shared store (documented in README).
 */
export class RateLimiter {
  private hits = new Map<string, { count: number; resetAt: number }>();
  private timer: NodeJS.Timeout;

  constructor(
    readonly limit: number,
    readonly windowMs: number,
  ) {
    this.timer = setInterval(() => this.prune(), Math.min(windowMs, 60_000));
    this.timer.unref();
  }

  /** Records a hit. Returns seconds to wait if the key is over its limit, otherwise 0. */
  hit(key: string, now = Date.now()): number {
    let entry = this.hits.get(key);
    if (!entry || entry.resetAt <= now) {
      entry = { count: 0, resetAt: now + this.windowMs };
      this.hits.set(key, entry);
    }
    entry.count++;
    return entry.count > this.limit ? Math.ceil((entry.resetAt - now) / 1000) : 0;
  }

  /** Checks without recording. */
  blockedFor(key: string, now = Date.now()): number {
    const entry = this.hits.get(key);
    if (!entry || entry.resetAt <= now || entry.count < this.limit) return 0;
    return Math.ceil((entry.resetAt - now) / 1000);
  }

  reset(key: string) {
    this.hits.delete(key);
  }

  private prune(now = Date.now()) {
    for (const [k, v] of this.hits) if (v.resetAt <= now) this.hits.delete(k);
  }

  middleware(keyFn: (req: Request) => string = (req) => req.ip ?? 'unknown') {
    return (req: Request, _res: Response, next: NextFunction) => {
      const wait = this.hit(keyFn(req));
      next(wait ? errors.tooManyRequests(wait) : undefined);
    };
  }
}
