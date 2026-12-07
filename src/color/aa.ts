/**
 * AAアシスト（β）。線の段差（ジャギー）の内側の角を見つけて、
 * パレットの中から線と背景の中間の色を提案する。
 *
 * 判定: 背景ピクセル Q の上下左右のうち、隣り合う2方向（例: 上と右）が線の色 c で、
 * 反対側の2方向（下と左）が背景 b のとき、Q は段差の角。
 * そこに c と b の中間色を置くと段差がなめらかに見える。
 * 背景が透明のところは混ぜる相手がいないので対象外。
 */
import { TRANSPARENT, type Rgb } from '../core/types';
import { oklabToRgb, rgbToOklab } from './oklab';
import { deltaE } from './oklab';

export interface AaSuggestion {
  x: number;
  y: number;
  /** 置く値（0=透明, n=palette[n-1]） */
  value: number;
  /** 元の値 */
  before: number;
}

function mix(a: Rgb, b: Rgb, t: number): Rgb {
  const p = rgbToOklab(a);
  const q = rgbToOklab(b);
  return oklabToRgb({ L: p.L + (q.L - p.L) * t, a: p.a + (q.a - p.a) * t, b: p.b + (q.b - p.b) * t });
}

/** パレットから target に一番近い値を返す。exclude に含まれる値は選ばない */
function nearestValue(palette: Rgb[], target: Rgb, exclude: number[]): { value: number; distance: number } {
  let value = 0;
  let distance = Infinity;
  palette.forEach((c, i) => {
    if (exclude.includes(i + 1)) return;
    const d = deltaE(c, target);
    if (d < distance) {
      distance = d;
      value = i + 1;
    }
  });
  return { value, distance };
}

export function suggestAa(cel: Uint8Array, w: number, h: number, palette: Rgb[], strength = 0.5): AaSuggestion[] {
  const at = (x: number, y: number) => (x < 0 || y < 0 || x >= w || y >= h ? -1 : cel[y * w + x]);
  const cache = new Map<string, number>();
  const out: AaSuggestion[] = [];
  // 隣り合う2方向（a と b）
  const corners: [number, number, number, number][] = [
    [0, -1, 1, 0], // 上・右
    [1, 0, 0, 1], // 右・下
    [0, 1, -1, 0], // 下・左
    [-1, 0, 0, -1], // 左・上
  ];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const b = at(x, y);
      if (b === TRANSPARENT) continue;
      for (const [ax, ay, bx, by] of corners) {
        const c = at(x + ax, y + ay);
        if (c <= 0 || c === b) continue;
        if (at(x + bx, y + by) !== c) continue;
        if (at(x - ax, y - ay) !== b || at(x - bx, y - by) !== b) continue;
        const key = `${c}/${b}`;
        let value = cache.get(key);
        if (value === undefined) {
          const target = mix(palette[c - 1], palette[b - 1], strength);
          const n = nearestValue(palette, target, [c, b]);
          // 中間色として遠すぎる色しかなければ提案しない
          const span = deltaE(palette[c - 1], palette[b - 1]);
          value = n.value && n.distance < span * 0.45 ? n.value : 0;
          cache.set(key, value);
        }
        if (value) out.push({ x, y, value, before: b });
        break;
      }
    }
  }
  return out;
}
