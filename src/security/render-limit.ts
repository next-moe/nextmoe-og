import type { Site } from './signature';

const MINUTE_MS = 60_000;
const DAY_MS = 86_400_000;

export class RateLimitedError extends Error {
  constructor(readonly retryAfterSeconds: number) {
    super('render limit reached');
  }
}

interface Usage {
  minute: number;
  inMinute: number;
  day: number;
  inDay: number;
}

/**
 * Per-site budget of drawn cards. Counted in this process: the service runs as one container,
 * and a deploy resetting the counts costs nothing.
 */
export class RenderLimiter {
  private readonly usage = new Map<string, Usage>();

  take = (site: Site, now = Date.now()): void => {
    if (site.rendersPerMinute === 0 && site.rendersPerDay === 0) return;
    const minute = Math.floor(now / MINUTE_MS);
    const day = Math.floor(now / DAY_MS);
    const before = this.usage.get(site.id);
    const inMinute = before?.minute === minute ? before.inMinute : 0;
    const inDay = before?.day === day ? before.inDay : 0;
    if (site.rendersPerDay > 0 && inDay >= site.rendersPerDay)
      throw new RateLimitedError(Math.ceil(((day + 1) * DAY_MS - now) / 1000));
    if (site.rendersPerMinute > 0 && inMinute >= site.rendersPerMinute)
      throw new RateLimitedError(Math.ceil(((minute + 1) * MINUTE_MS - now) / 1000));
    this.usage.set(site.id, { minute, inMinute: inMinute + 1, day, inDay: inDay + 1 });
  };
}

export const renderLimiter = new RenderLimiter();
