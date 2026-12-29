import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { listed, draw } = vi.hoisted(() => ({
  listed: new Map<string, Record<string, unknown>>(),
  draw: vi.fn(),
}));

vi.mock('../src/registry', () => ({
  registry: { loaded: true, size: 0, find: async (id: string) => listed.get(id) ?? null },
}));
vi.mock('../src/render/renderer', () => ({
  QueueFullError: class extends Error {},
  renderService: { draw },
}));

process.env.CACHE_DIR = await mkdtemp(join(tmpdir(), 'og-routes-'));
const { ogRoutes } = await import('../src/routes/og');
const { encodePayload } = await import('../src/http/params');
const { keyIdOf, sign, signedMessage } = await import('../src/security/signature');

const register = (id: string, brand: string, perMinute = 0) => {
  const secret = `ogk_${id}.${'s'.repeat(32)}`;
  listed.set(`ogk_${id}`, {
    id: `ogk_${id}`,
    secret,
    client_id: `client-${id}`,
    brand,
    renders_per_minute: perMinute,
    renders_per_day: 0,
  });
  return secret;
};

const url = (secret: string, title: string, template = 'topic', k = keyIdOf(secret)) => {
  const d = encodePayload({ title });
  const query = new URLSearchParams({ d, sig: sign(secret, signedMessage(template, d)) });
  if (k !== null) query.set('k', k);
  return `/${template}?${query}`;
};

beforeEach(() => {
  listed.clear();
  draw.mockReset();
  draw.mockImplementation(async (_template, _fields, brand: string) => ({
    body: Buffer.from(brand),
    format: 'webp',
    degraded: false,
  }));
});

const card = async (path: string) => {
  const res = await ogRoutes.request(path);
  return { status: res.status, cache: res.headers.get('x-cache'), body: await res.text() };
};

describe('GET /v1/og/:template', () => {
  it('draws a registered site with its own wordmark, and serves the repeat from cache', async () => {
    const key = register('first', '一个博客');
    expect(await card(url(key, 'A'))).toEqual({ status: 200, cache: 'MISS', body: '一个博客' });
    expect(await card(url(key, 'A'))).toEqual({ status: 200, cache: 'HIT', body: '一个博客' });
  });

  it('never serves one site a card carrying another site’s wordmark', async () => {
    const a = register('siteA', '甲站');
    const b = register('siteB', '乙站');
    expect((await card(url(a, 'same'))).body).toBe('甲站');
    expect((await card(url(b, 'same'))).body).toBe('乙站');
    expect((await card(url('letmoe-secret', 'same'))).body).toBe('NextMoe·未萌');
  });

  it('keeps accepting URLs signed with an OG_SITE_KEYS secret', async () => {
    expect((await card(url('letmoe-secret', 'old link'))).status).toBe(200);
  });

  it('tells an unknown key from a bad signature', async () => {
    const key = register('mine', '甲站');
    const other = register('theirs', '乙站');
    const refused = async (path: string) => {
      const res = await ogRoutes.request(path);
      return [res.status, await res.json()];
    };
    expect(await refused(url('ogk_gone.x', 'A'))).toEqual([403, { error: 'unknown_key' }]);
    expect(await refused(url(key, 'A', 'topic', 'ogk_theirs'))).toEqual([
      403,
      { error: 'bad_signature' },
    ]);
    expect(await refused(url(key, 'A', 'topic', null))).toEqual([403, { error: 'bad_signature' }]);
    expect(await refused(url(other.split('.')[1]!, 'A', 'topic', 'ogk_theirs'))).toEqual([
      403,
      { error: 'bad_signature' },
    ]);
    expect(await refused(url(key, 'A').replace('/topic', '/work'))).toEqual([
      403,
      { error: 'bad_signature' },
    ]);
    expect(await refused(url('letmoe-secret', 'A', 'topic', 'ogk_mine'))).toEqual([
      403,
      { error: 'bad_signature' },
    ]);
    expect(draw).not.toHaveBeenCalled();
  });

  it('stops working for a key that was deleted, cached or not', async () => {
    const key = register('gone', '甲站');
    expect((await card(url(key, 'cached'))).status).toBe(200);
    listed.delete('ogk_gone');
    expect((await card(url(key, 'cached'))).status).toBe(403);
  });

  it('limits what a site has drawn, not what it is served', async () => {
    const key = register('busy', '甲站', 2);
    await card(url(key, '1'));
    await card(url(key, '2'));
    const third = await ogRoutes.request(url(key, '3'));
    expect([third.status, await third.json()]).toEqual([429, { error: 'rate_limited' }]);
    expect(Number(third.headers.get('retry-after'))).toBeGreaterThan(0);
    expect((await card(url(key, '1'))).cache).toBe('HIT');
    expect(draw).toHaveBeenCalledTimes(2);
  });
});

describe('POST /v1/og/:template', () => {
  it('takes the whole key as the bearer token and warms the URL the GET asks for', async () => {
    const key = register('post', '甲站');
    const post = (token: string) =>
      ogRoutes.request('/topic', {
        method: 'POST',
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body: JSON.stringify({ d: encodePayload({ title: 'warm' }) }),
      });
    expect((await post(key)).status).toBe(200);
    expect((await card(url(key, 'warm'))).cache).toBe('HIT');
    expect((await post('ogk_post')).status).toBe(401);
    expect((await post(`${key}x`)).status).toBe(401);
    expect((await post('letmoe-secret')).status).toBe(200);
  });

  it('refuses a body far larger than any card needs', async () => {
    const res = await ogRoutes.request('/topic', {
      method: 'POST',
      headers: { authorization: `Bearer ${register('big', '甲站')}` },
      body: JSON.stringify({ title: 'x'.repeat(20_000) }),
    });
    expect(res.status).toBe(413);
    expect(draw).not.toHaveBeenCalled();
  });
});
