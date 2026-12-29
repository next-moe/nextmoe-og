import type { MiddlewareHandler } from 'hono';
import { type Site, bearerSite, unconfigured } from '../security/signature';

/** The verified site travels in a context variable; every render needs it for the wordmark. */
export type SiteEnv = { Variables: { site?: Site } };

export const bearerAuth: MiddlewareHandler<SiteEnv> = async (c, next) => {
  if (unconfigured()) return c.json({ error: 'service_unconfigured' }, 503);
  const header = c.req.header('authorization') ?? '';
  const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
  const site = token ? await bearerSite(token) : null;
  if (!site) return c.json({ error: 'unauthorized' }, 401);
  c.set('site', site);
  await next();
};
