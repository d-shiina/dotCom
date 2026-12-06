/**
 * OKLab / OKLCH 変換。見た目の明るさが均等になる色空間で計算するため。
 * 参考: Björn Ottosson, "A perceptual color space for image processing" (2020)
 */
import type { Rgb } from '../core/types';

export interface Lab {
  L: number;
  a: number;
  b: number;
}

export interface Lch {
  L: number;
  C: number;
  /** 度 (0-360) */
  h: number;
}

const toLinear = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const toGamma = (c: number) => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);

export function rgbToOklab(rgb: Rgb): Lab {
  const r = toLinear(((rgb >> 16) & 255) / 255);
  const g = toLinear(((rgb >> 8) & 255) / 255);
  const b = toLinear((rgb & 255) / 255);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return {
    L: 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    a: 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    b: 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  };
}

/** 線形RGB（0-1、範囲外もそのまま返す） */
function oklabToLinear({ L, a, b }: Lab): [number, number, number] {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
}

export function inGamut(lab: Lab, eps = 1e-4): boolean {
  return oklabToLinear(lab).every((c) => c >= -eps && c <= 1 + eps);
}

export function oklabToRgb(lab: Lab): Rgb {
  const [r, g, b] = oklabToLinear(lab).map((c) => Math.round(toGamma(Math.min(1, Math.max(0, c))) * 255));
  return (r << 16) | (g << 8) | b;
}

export function labToLch({ L, a, b }: Lab): Lch {
  const h = (Math.atan2(b, a) * 180) / Math.PI;
  return { L, C: Math.hypot(a, b), h: h < 0 ? h + 360 : h };
}

export function lchToLab({ L, C, h }: Lch): Lab {
  const r = (h * Math.PI) / 180;
  return { L, a: C * Math.cos(r), b: C * Math.sin(r) };
}

/** 色相と明度を保ったまま、sRGBに収まるまで彩度を下げる */
export function lchToRgbClamped(lch: Lch): Rgb {
  const L = Math.min(1, Math.max(0, lch.L));
  let lo = 0;
  let hi = lch.C;
  if (inGamut(lchToLab({ L, C: hi, h: lch.h }))) return oklabToRgb(lchToLab({ L, C: hi, h: lch.h }));
  for (let i = 0; i < 20; i++) {
    const mid = (lo + hi) / 2;
    if (inGamut(lchToLab({ L, C: mid, h: lch.h }))) lo = mid;
    else hi = mid;
  }
  return oklabToRgb(lchToLab({ L, C: lo, h: lch.h }));
}

/** OKLab上の距離（ΔE_ok）。0.02未満くらいだと見分けにくい */
export function deltaE(a: Rgb, b: Rgb): number {
  const p = rgbToOklab(a);
  const q = rgbToOklab(b);
  return Math.hypot(p.L - q.L, p.a - q.a, p.b - q.b);
}

export function hex(rgb: Rgb): string {
  return `#${rgb.toString(16).padStart(6, '0')}`;
}

export function parseHex(s: string): Rgb {
  const m = /^#?([0-9a-f]{6})$/i.exec(s.trim());
  if (!m) throw new Error(`色の形式が不正: ${s}`);
  return parseInt(m[1], 16);
}
