import { z } from 'zod';
import { OG_SIZE, avatar, clampOne, escapeHtml, palette, wordmark, initialOf } from './layout';
import type { Template } from './types';

const RecapSchema = z.object({
  heading: z.string().min(1).max(40),
  name: z.string().min(1).max(80),
  avatar: z.url().max(1000).optional(),
  caption: z.string().max(20).optional(),
  title: z.string().min(1).max(12),
  stats: z
    .array(z.object({ label: z.string().min(1).max(12), value: z.string().min(1).max(12) }))
    .max(4)
    .default([]),
  scene: z.url().max(1000).optional(),
  figure: z.url().max(1000).optional(),
  logo: z.url().max(1000).optional(),
});

export type RecapFields = z.infer<typeof RecapSchema>;

/**
 * A white edge round the title. takumi paints -webkit-text-stroke over the fill whatever
 * paint-order says, which buried the glyphs, so the edge is a ring of hard shadows.
 */
const edge = Array.from({ length: 32 }, (_, i) => {
  const radius = i % 2 ? 8 : 4;
  const angle = (i * Math.PI) / 16;
  return `${(Math.cos(angle) * radius).toFixed(1)}px ${(Math.sin(angle) * radius).toFixed(1)}px 0 ${palette.paper}`;
}).join(',');

const stat = (label: string, value: string): string =>
  `<div style="display:flex;flex-direction:column;flex-shrink:0">
     <div style="display:flex;font-size:22px;font-weight:600;color:${palette.inkSoft};white-space:nowrap">${escapeHtml(label)}</div>
     <div style="display:flex;font-size:44px;font-weight:800;line-height:1.15;color:${palette.ink};font-variant-numeric:tabular-nums;white-space:nowrap">${escapeHtml(value)}</div>
   </div>`;

export const recap: Template<RecapFields> = {
  name: 'recap',
  size: OG_SIZE,
  schema: RecapSchema,
  images: (f) => [f.scene, f.figure, f.logo, f.avatar].filter((url) => url !== undefined),
  html: (f, loaded, brand) => {
    const got = (url: string | undefined) => (url && loaded.has(url) ? url : null);
    const scene = got(f.scene);
    const figure = got(f.figure);
    const logo = got(f.logo);
    const titleSize = f.title.length > 8 ? 64 : f.title.length > 6 ? 84 : 104;

    return `<div style="position:relative;display:flex;width:${OG_SIZE.width}px;height:${OG_SIZE.height}px;background-color:${palette.ribbon};font-family:'NextMoe Sans','NextMoe SC','NextMoe JP'">
      ${scene ? `<img src="${escapeHtml(scene)}" style="position:absolute;left:0;top:0;width:${OG_SIZE.width}px;height:${OG_SIZE.height}px;object-fit:cover" />` : ''}
      ${figure ? `<img src="${escapeHtml(figure)}" style="position:absolute;right:20px;top:26px;width:620px;height:760px;object-fit:contain;object-position:center top" />` : ''}
      <div style="position:absolute;left:0;top:0;width:${OG_SIZE.width}px;height:${OG_SIZE.height}px;border:12px solid ${palette.paper}"></div>
      <div style="position:absolute;left:48px;top:40px;display:flex;flex-direction:column;align-items:flex-start;width:640px">
        ${
          logo
            ? `<img src="${escapeHtml(logo)}" style="width:380px;height:204px;object-fit:contain;object-position:left top" />`
            : `<div style="display:flex;font-size:64px;font-weight:800;color:${palette.paper}">${escapeHtml(f.heading)}</div>`
        }
        <div style="display:flex;flex-direction:row;align-items:center;margin-top:14px;max-width:560px;background-color:${palette.paper};border-radius:9999px;padding:8px 26px 8px 8px">
          ${avatar(got(f.avatar), initialOf(f.name), 60)}
          <div style="display:flex;margin-left:16px;font-size:34px;font-weight:800;color:${palette.ink};${clampOne}">${escapeHtml(f.name)}</div>
          ${f.caption ? `<div style="display:flex;flex-shrink:0;margin-left:14px;font-size:24px;font-weight:600;color:${palette.inkSoft};white-space:nowrap">${escapeHtml(f.caption)}</div>` : ''}
        </div>
        <div style="display:flex;margin-top:10px;font-size:${titleSize}px;font-weight:900;line-height:1.25;letter-spacing:-1px;color:${palette.seal};text-shadow:${edge};white-space:nowrap">${escapeHtml(f.title)}</div>
      </div>
      <div style="position:absolute;left:44px;bottom:40px;display:flex;flex-direction:row;align-items:center;width:1112px;background-color:${palette.paper};border-radius:22px;padding:16px 30px">
        <div style="display:flex;flex-direction:row;gap:44px;flex:1">${f.stats.map((s) => stat(s.label, s.value)).join('')}</div>
        ${wordmark(brand)}
      </div>
    </div>`;
  },
  sample: {
    heading: '2026 年终总结',
    name: '鲲',
    avatar: 'https://www.kungal.com/favicon.webp',
    caption: '获得称号',
    title: '论坛话痨',
    stats: [
      { label: 'Galgame 指数', value: '598' },
      { label: '陪伴论坛', value: '1,153 天' },
      { label: '说过的话', value: '738' },
      { label: '收到的喜欢', value: '3,343' },
    ],
    scene: 'https://www.kungal.com/annual-recap/scene/discussion.webp',
    figure: 'https://www.kungal.com/annual-recap/figure/talk-active.webp',
    logo: 'https://www.kungal.com/annual-recap/cover/logo.webp',
  },
};
