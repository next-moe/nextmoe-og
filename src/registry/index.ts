import { join, resolve } from 'node:path';
import { config } from '../config';
import { KeyRegistry } from './registry';

export const registry = new KeyRegistry(
  config.registry && {
    ...config.registry,
    snapshotPath: join(resolve(config.CACHE_DIR), 'registry.json'),
  },
);
