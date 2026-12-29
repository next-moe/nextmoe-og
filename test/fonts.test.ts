import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { faces } from '../src/render/fonts';
import { fontStack } from '../src/templates/layout';

describe('fonts', () => {
  it('downloads every registered face, and every stack can reach it', async () => {
    const script = await readFile(new URL('../scripts/download-fonts.ts', import.meta.url), 'utf8');
    for (const { file, family } of faces) {
      expect(script, file).toContain(`file: '${file}'`);
      for (const [name, stack] of Object.entries(fontStack))
        expect(stack, `${name} is missing ${family}`).toContain(`'${family}'`);
    }
  });

  it('asks for emoji last, so digits and symbols keep their text shape', () => {
    for (const stack of Object.values(fontStack)) expect(stack).toMatch(/,'NextMoe Emoji'$/);
  });
});
