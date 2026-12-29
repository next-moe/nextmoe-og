import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { z } from 'zod';
import { log } from '../log';

const RegistryKeySchema = z.object({
  id: z.string().min(1),
  secret: z.string().min(1),
  client_id: z.string().min(1),
  brand: z.string().min(1),
  renders_per_minute: z.number().int().nonnegative(),
  renders_per_day: z.number().int().nonnegative(),
});

const RegistrySchema = z.object({ etag: z.string(), keys: z.array(RegistryKeySchema) });
const EnvelopeSchema = z.object({ code: z.literal(0), data: RegistrySchema });

export type RegistryKey = z.infer<typeof RegistryKeySchema>;
type Registry = z.infer<typeof RegistrySchema>;

export interface RegistryOptions {
  url: string;
  clientId: string;
  clientSecret: string;
  snapshotPath: string;
}

const POLL_MS = 30_000;
const EARLY_REFRESH_MS = 5_000;
const FETCH_TIMEOUT_MS = 5_000;

/**
 * The list of sites allowed to sign cards, pulled from infra. Requests only ever read the
 * in-memory copy; when infra is unreachable the last list stays in force, across restarts too.
 */
export class KeyRegistry {
  private keys = new Map<string, RegistryKey>();
  private etag: string | null = null;
  private confirmedAt: number | null = null;
  private attemptedAt = 0;
  private refreshing: Promise<void> | null = null;
  private timer: NodeJS.Timeout | null = null;

  constructor(private readonly options: RegistryOptions | null) {}

  get size(): number {
    return this.keys.size;
  }

  /** False until any list has been read, from infra or from disk. */
  get loaded(): boolean {
    return this.etag !== null;
  }

  status = () => ({
    status:
      this.options === null
        ? 'disabled'
        : !this.loaded
          ? 'empty'
          : this.confirmedAt !== null && Date.now() - this.confirmedAt < POLL_MS * 3
            ? 'ok'
            : 'stale',
    keys: this.keys.size,
    ageSeconds:
      this.confirmedAt === null ? null : Math.round((Date.now() - this.confirmedAt) / 1000),
  });

  start = async (): Promise<void> => {
    if (this.options === null) return;
    await this.restore();
    await this.refresh();
    this.timer = setInterval(() => void this.refresh(), POLL_MS);
    this.timer.unref();
  };

  stop = (): void => {
    if (this.timer) clearInterval(this.timer);
  };

  /** A key minted seconds ago is not in the list yet, so an unknown id may bring the poll forward. */
  find = async (id: string): Promise<RegistryKey | null> => {
    const known = this.keys.get(id);
    if (known || this.options === null) return known ?? null;
    if (this.refreshing || Date.now() - this.attemptedAt >= EARLY_REFRESH_MS) await this.refresh();
    return this.keys.get(id) ?? null;
  };

  refresh = (): Promise<void> => {
    this.refreshing ??= this.pull()
      .catch((e: Error) =>
        log.warn({ err: e.message, ...this.status() }, 'key registry poll failed'),
      )
      .finally(() => {
        this.refreshing = null;
      });
    return this.refreshing;
  };

  private pull = async (): Promise<void> => {
    if (this.options === null) return;
    this.attemptedAt = Date.now();
    const { url, clientId, clientSecret } = this.options;
    const res = await fetch(url, {
      headers: {
        Authorization: `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString('base64')}`,
        ...(this.etag === null ? {} : { 'If-None-Match': this.etag }),
      },
      redirect: 'error',
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (res.status === 304) {
      this.confirmedAt = Date.now();
      return;
    }
    if (!res.ok) throw new Error(`registry answered ${res.status}`);
    const { data } = EnvelopeSchema.parse(await res.json());
    this.apply(data);
    this.confirmedAt = Date.now();
    log.info({ keys: this.keys.size }, 'key registry updated');
    await this.persist(data).catch((e: Error) =>
      log.warn({ err: e.message }, 'key registry snapshot not written'),
    );
  };

  private apply = (registry: Registry): void => {
    this.keys = new Map(registry.keys.map((key) => [key.id, key]));
    this.etag = registry.etag;
  };

  private persist = async (registry: Registry): Promise<void> => {
    const path = this.options!.snapshotPath;
    await mkdir(dirname(path), { recursive: true });
    await writeFile(`${path}.tmp`, JSON.stringify(registry), { mode: 0o600 });
    await rename(`${path}.tmp`, path);
  };

  private restore = async (): Promise<void> => {
    const raw = await readFile(this.options!.snapshotPath, 'utf8').catch(() => null);
    if (raw === null) return;
    try {
      this.apply(RegistrySchema.parse(JSON.parse(raw)));
      log.info({ keys: this.keys.size }, 'key registry restored from disk');
    } catch (e) {
      log.warn({ err: (e as Error).message }, 'key registry snapshot unreadable');
    }
  };
}
