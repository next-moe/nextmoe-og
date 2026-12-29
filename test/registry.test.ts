import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { type Server, createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { KeyRegistry } from '../src/registry/registry';

const entry = (id: string) => ({
  id,
  secret: `${id}.secret`,
  client_id: 'app-1',
  brand: '一个博客',
  renders_per_minute: 60,
  renders_per_day: 10_000,
});

let server: Server;
let dir: string;
let answer: { status: number; body: string; etag: string };
let requests: { authorization?: string; ifNoneMatch?: string }[];
const registries: KeyRegistry[] = [];

const serveKeys = (etag: string, ...ids: string[]) => {
  const data = { etag, keys: ids.map(entry) };
  answer = { status: 200, etag, body: JSON.stringify({ code: 0, message: '成功', data }) };
};

const open = (): KeyRegistry => {
  const { port } = server.address() as AddressInfo;
  const registry = new KeyRegistry({
    url: `http://127.0.0.1:${port}/api/v1/og/registry`,
    clientId: 'og',
    clientSecret: 's3cret',
    snapshotPath: join(dir, 'cache', 'registry.json'),
  });
  registries.push(registry);
  return registry;
};

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'og-registry-'));
  requests = [];
  server = createServer((req, res) => {
    const ifNoneMatch = req.headers['if-none-match'];
    requests.push({ authorization: req.headers.authorization, ifNoneMatch });
    const same = answer.status === 200 && ifNoneMatch === answer.etag;
    res.writeHead(same ? 304 : answer.status, { ETag: answer.etag });
    res.end(same ? undefined : answer.body);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
});

afterEach(async () => {
  vi.useRealTimers();
  for (const registry of registries.splice(0)) registry.stop();
  await new Promise((resolve) => server.close(resolve));
  await rm(dir, { recursive: true, force: true });
});

describe('KeyRegistry', () => {
  it('reads the list with client credentials, then asks only for changes', async () => {
    serveKeys('"1"', 'ogk_a');
    const registry = open();
    await registry.start();
    expect((await registry.find('ogk_a'))?.brand).toBe('一个博客');
    await registry.refresh();
    expect(registry.size).toBe(1);
    expect(requests).toEqual([
      { authorization: `Basic ${btoa('og:s3cret')}`, ifNoneMatch: undefined },
      { authorization: `Basic ${btoa('og:s3cret')}`, ifNoneMatch: '"1"' },
    ]);
    expect(registry.status()).toMatchObject({ status: 'ok', keys: 1 });
  });

  it('drops a key that left the list', async () => {
    serveKeys('"1"', 'ogk_a', 'ogk_b');
    const registry = open();
    await registry.start();
    serveKeys('"2"', 'ogk_b');
    await registry.refresh();
    expect(await registry.find('ogk_a')).toBeNull();
    expect(await registry.find('ogk_b')).not.toBeNull();
  });

  it('keeps the last list through errors and answers that make no sense', async () => {
    serveKeys('"1"', 'ogk_a');
    const registry = open();
    await registry.start();
    for (const broken of [
      { status: 401, body: '{"code":15001}' },
      { status: 500, body: 'oops' },
      { status: 200, body: '<html>' },
      { status: 200, body: '{"code":0,"data":{"etag":"x"}}' },
      { status: 200, body: '{"code":3,"data":{"etag":"x","keys":[]}}' },
    ]) {
      answer = { ...broken, etag: '"other"' };
      await registry.refresh();
      expect(await registry.find('ogk_a'), broken.body).not.toBeNull();
    }
    expect(registry.loaded).toBe(true);
  });

  it('starts from the copy on disk when infra is down', async () => {
    serveKeys('"1"', 'ogk_a');
    await open().start();
    const path = join(dir, 'cache', 'registry.json');
    expect((await stat(path)).mode & 0o777).toBe(0o600);
    expect(JSON.parse(await readFile(path, 'utf8'))).toMatchObject({ etag: '"1"' });

    answer = { status: 503, body: '', etag: '' };
    const restarted = open();
    await restarted.start();
    expect(await restarted.find('ogk_a')).not.toBeNull();
    expect(restarted.status()).toMatchObject({ status: 'stale', ageSeconds: null });
  });

  it('looks up a key minted since the last poll, but not on every unknown id', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    serveKeys('"1"', 'ogk_a');
    const registry = open();
    await registry.start();
    serveKeys('"2"', 'ogk_a', 'ogk_new');
    expect(await registry.find('ogk_new')).toBeNull();
    expect(requests).toHaveLength(1);

    vi.setSystemTime(Date.now() + 5_000);
    const found = await Promise.all([
      registry.find('ogk_new'),
      registry.find('ogk_new'),
      registry.find('ogk_nobody'),
    ]);
    expect(found.map((key) => key?.id)).toEqual(['ogk_new', 'ogk_new', undefined]);
    expect(requests).toHaveLength(2);
  });

  it('says so when it is off or has never seen a list', async () => {
    const off = new KeyRegistry(null);
    await off.start();
    expect(off.status()).toMatchObject({ status: 'disabled', keys: 0 });
    expect(await off.find('ogk_a')).toBeNull();

    answer = { status: 500, body: '', etag: '' };
    const registry = open();
    await registry.start();
    expect(registry.loaded).toBe(false);
    expect(registry.status().status).toBe('empty');
  });
});
