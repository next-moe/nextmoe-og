import { createHash } from 'node:crypto';

/**
 * Cache key = site + template + the exact `d` payload. Idempotent by construction: a field
 * change makes a new `d`, a new URL and a new key, so there is no invalidation protocol.
 *
 * The site is in the key because the card carries that site's wordmark. Without it two sites
 * signing the same payload share one entry and whoever renders second is served the first
 * one's brand — byte-identical from the cache's point of view, and wrong.
 */
/** Bump when the same payload should draw differently, or cards drawn the old way live on for 30 days. */
const LOOK = 2;

export const cacheKey = (
  site: string,
  template: string,
  payload: string,
  format: string,
): string =>
  createHash('sha256').update(`${LOOK} ${site} ${template} ${payload} ${format}`).digest('hex');
