import { describe, expect, it } from 'vitest';
import { RateLimitedError, RenderLimiter } from '../src/security/render-limit';
import type { Site } from '../src/security/signature';

const site = (id: string, rendersPerMinute: number, rendersPerDay: number): Site => ({
  id,
  cacheId: id,
  brand: id,
  rendersPerMinute,
  rendersPerDay,
});

const NOON = Date.UTC(2026, 0, 1, 12, 0, 30);

const refusal = (act: () => void): number | null => {
  try {
    act();
    return null;
  } catch (e) {
    if (e instanceof RateLimitedError) return e.retryAfterSeconds;
    throw e;
  }
};

describe('RenderLimiter', () => {
  it('refuses past the minute budget and starts over the next minute', () => {
    const limiter = new RenderLimiter();
    const blog = site('blog', 2, 100);
    limiter.take(blog, NOON);
    limiter.take(blog, NOON);
    expect(refusal(() => limiter.take(blog, NOON))).toBe(30);
    expect(refusal(() => limiter.take(blog, NOON + 30_000))).toBeNull();
  });

  it('refuses past the day budget until midnight UTC, and a refusal costs nothing', () => {
    const limiter = new RenderLimiter();
    const blog = site('blog', 0, 3);
    for (let i = 0; i < 3; i++) limiter.take(blog, NOON + i * 60_000);
    expect(refusal(() => limiter.take(blog, NOON + 3_600_000))).toBe(11 * 3600 - 30);
    expect(refusal(() => limiter.take(blog, Date.UTC(2026, 0, 2)))).toBeNull();
  });

  it('counts each site alone and leaves unlimited ones alone', () => {
    const limiter = new RenderLimiter();
    limiter.take(site('a', 1, 0), NOON);
    expect(refusal(() => limiter.take(site('b', 1, 0), NOON))).toBeNull();
    expect(refusal(() => limiter.take(site('a', 1, 0), NOON))).toBe(30);
    for (let i = 0; i < 500; i++) limiter.take(site('ours', 0, 0), NOON);
  });
});
