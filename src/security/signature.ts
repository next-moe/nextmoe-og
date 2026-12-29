import { createHmac, timingSafeEqual } from 'node:crypto';
import { config } from '../config';
import { registry } from '../registry';
import type { RegistryKey } from '../registry/registry';
import { brandFor } from '../templates/layout';

/** Who signed a card. `cacheId` separates caches: two sites may sign the same payload. */
export interface Site {
  id: string;
  cacheId: string;
  brand: string;
  /** 0 = no limit. */
  rendersPerMinute: number;
  rendersPerDay: number;
}

export type Verdict = { site: Site } | { error: 'bad_signature' | 'unknown_key' };

const KEY_ID_PREFIX = 'ogk_';

/** `ogk_<id>.<secret>`: the part before the dot is public and travels in the URL as `k`. */
export const keyIdOf = (key: string): string | null =>
  key.startsWith(KEY_ID_PREFIX) ? (key.split('.', 1)[0] ?? null) : null;

export const sign = (secret: string, message: string): string =>
  createHmac('sha256', secret).update(message).digest('base64url');

/**
 * What actually gets signed. The template lives in the URL path, so signing `d` alone let a
 * captured card URL be replayed against every other template — zod strips unknown keys, so
 * overlapping payloads rendered happily. `\n` cannot occur in base64url, so the join is
 * unambiguous. Changing this format invalidates every URL already in the wild.
 */
export const signedMessage = (template: string, payload: string): string =>
  `${template}\n${payload}`;

const equals = (a: string, b: string): boolean => {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
};

const envSite = (id: string): Site => ({
  id,
  cacheId: id,
  brand: brandFor(id),
  rendersPerMinute: 0,
  rendersPerDay: 0,
});

const registeredSite = (key: RegistryKey): Site => ({
  id: key.client_id,
  cacheId: `app:${key.client_id}:${encodeURIComponent(key.brand)}`,
  brand: key.brand,
  rendersPerMinute: key.renders_per_minute,
  rendersPerDay: key.renders_per_day,
});

/**
 * URLs signed with an OG_SITE_KEYS secret carry no key id, so those few are tried in turn.
 * Everything from the registry names its key in `k`.
 */
export const verify = async (
  template: string,
  payload: string,
  signature: string,
  keyId?: string,
): Promise<Verdict> => {
  const message = signedMessage(template, payload);
  if (keyId !== undefined) {
    const key = await registry.find(keyId);
    if (!key) return { error: 'unknown_key' };
    return equals(sign(key.secret, message), signature)
      ? { site: registeredSite(key) }
      : { error: 'bad_signature' };
  }
  for (const [site, secret] of config.siteKeys) {
    if (equals(sign(secret, message), signature)) return { site: envSite(site) };
  }
  return { error: 'bad_signature' };
};

export const bearerSite = async (token: string): Promise<Site | null> => {
  const keyId = keyIdOf(token);
  if (keyId !== null) {
    const key = await registry.find(keyId);
    return key && equals(key.secret, token) ? registeredSite(key) : null;
  }
  for (const [site, secret] of config.siteKeys) {
    if (equals(secret, token)) return envSite(site);
  }
  return null;
};

/** Nobody could be verified right now, whatever they send. */
export const unconfigured = (): boolean => config.siteKeys.size === 0 && !registry.loaded;
