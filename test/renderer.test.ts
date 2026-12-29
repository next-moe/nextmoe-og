import { beforeEach, describe, expect, it, vi } from 'vitest';

const { render, loadImages } = vi.hoisted(() => ({ render: vi.fn(), loadImages: vi.fn() }));
vi.mock('takumi-js', () => ({ render }));
vi.mock('takumi-js/node', () => ({ Renderer: class {} }));
vi.mock('../src/render/fonts', () => ({ registerFonts: async () => 1 }));
vi.mock('../src/render/images', () => ({ loadImages }));

import { renderService } from '../src/render/renderer';
import { work } from '../src/templates/work';

const COVER = 'https://cdn.example.com/cover.webp';
const draw = () => renderService.draw(work, { title: '終ノ空', cover: COVER, badges: [] }, '甲站');

beforeEach(() => {
  render.mockReset();
  loadImages.mockReset();
  loadImages.mockResolvedValue([{ src: COVER, data: new ArrayBuffer(4) }]);
});

describe('draw', () => {
  it('draws the card without its cover when the cover cannot be decoded', async () => {
    render
      .mockRejectedValueOnce(new Error('The image format could not be determined'))
      .mockResolvedValueOnce(new Uint8Array([1]));
    expect(await draw()).toMatchObject({ degraded: true, body: Buffer.from([1]) });
    expect(render.mock.calls[0]![0]).toContain('<img');
    expect(render.mock.calls[1]![0]).not.toContain('<img');
    expect(render.mock.calls[1]![1]).toMatchObject({ images: [] });
  });

  it('is not degraded when the cover was drawn', async () => {
    render.mockResolvedValueOnce(new Uint8Array([1]));
    expect(await draw()).toMatchObject({ degraded: false });
    expect(render).toHaveBeenCalledTimes(1);
  });

  it('still fails when there was no image to blame', async () => {
    loadImages.mockResolvedValue([]);
    render.mockRejectedValue(new Error('InvalidArg'));
    await expect(draw()).rejects.toThrow('InvalidArg');
    expect(render).toHaveBeenCalledTimes(1);
  });
});
