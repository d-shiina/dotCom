/**
 * RGBA画像をパレット番号の配列にする（画像の取り込み用）。
 * 色数が上限を超える場合は OKLab 上の k-means で減色する。
 */
import { oklabToRgb, rgbToOklab, type Lab } from '../color/oklab';
import type { Rgb } from '../core/types';

export interface IndexedImage {
  width: number;
  height: number;
  palette: Rgb[];
  /** 0=透明, n=palette[n-1] */
  pixels: Uint8Array;
}

export function indexImage(rgba: Uint8ClampedArray | Uint8Array, width: number, height: number, maxColors = 255): IndexedImage {
  const n = width * height;
  const counts = new Map<Rgb, number>();
  for (let i = 0; i < n; i++) {
    if (rgba[i * 4 + 3] < 128) continue;
    const c = (rgba[i * 4] << 16) | (rgba[i * 4 + 1] << 8) | rgba[i * 4 + 2];
    counts.set(c, (counts.get(c) ?? 0) + 1);
  }
  let palette: Rgb[];
  let lookup: (c: Rgb) => number;
  if (counts.size <= maxColors) {
    // 暗い順に並べるとランプ検出が効きやすい
    palette = [...counts.keys()].sort((a, b) => rgbToOklab(a).L - rgbToOklab(b).L);
    const index = new Map(palette.map((c, i) => [c, i + 1]));
    lookup = (c) => index.get(c)!;
  } else {
    palette = kmeans(counts, maxColors);
    const labs = palette.map(rgbToOklab);
    const memo = new Map<Rgb, number>();
    lookup = (c) => {
      let v = memo.get(c);
      if (v === undefined) {
        v = nearest(labs, rgbToOklab(c)) + 1;
        memo.set(c, v);
      }
      return v;
    };
  }
  const pixels = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    if (rgba[i * 4 + 3] < 128) continue;
    pixels[i] = lookup((rgba[i * 4] << 16) | (rgba[i * 4 + 1] << 8) | rgba[i * 4 + 2]);
  }
  return { width, height, palette, pixels };
}

function dist2(p: Lab, q: Lab): number {
  return (p.L - q.L) ** 2 + (p.a - q.a) ** 2 + (p.b - q.b) ** 2;
}

function nearest(labs: Lab[], q: Lab): number {
  let best = 0;
  let bd = Infinity;
  for (let i = 0; i < labs.length; i++) {
    const d = dist2(labs[i], q);
    if (d < bd) {
      bd = d;
      best = i;
    }
  }
  return best;
}

function kmeans(counts: Map<Rgb, number>, k: number): Rgb[] {
  const colors = [...counts.entries()].map(([c, w]) => ({ lab: rgbToOklab(c), w }));
  // 初期値: 出現数の多い色から、互いに離れたものを選ぶ
  colors.sort((a, b) => b.w - a.w);
  const centers: Lab[] = [];
  for (const c of colors) {
    if (centers.length >= k) break;
    if (centers.every((m) => dist2(m, c.lab) > 0.0004)) centers.push({ ...c.lab });
  }
  for (const c of colors) {
    if (centers.length >= k) break;
    centers.push({ ...c.lab });
  }
  for (let iter = 0; iter < 12; iter++) {
    const sum = centers.map(() => ({ L: 0, a: 0, b: 0, w: 0 }));
    for (const c of colors) {
      const j = nearest(centers, c.lab);
      sum[j].L += c.lab.L * c.w;
      sum[j].a += c.lab.a * c.w;
      sum[j].b += c.lab.b * c.w;
      sum[j].w += c.w;
    }
    sum.forEach((s, j) => {
      if (s.w) centers[j] = { L: s.L / s.w, a: s.a / s.w, b: s.b / s.w };
    });
  }
  const out = [...new Set(centers.map(oklabToRgb))];
  return out.sort((a, b) => rgbToOklab(a).L - rgbToOklab(b).L);
}
