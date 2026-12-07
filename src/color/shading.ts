/**
 * パレットの中から「ランプ」（同系色の明暗の並び）を見つけ、
 * 陰影ブラシで1段明るく・暗くするための対応表を作る。
 */
import type { Rgb } from '../core/types';
import { labToLch, rgbToOklab } from './oklab';

/** 色相の差（度、0-180） */
function hueDiff(a: number, b: number): number {
  const d = Math.abs(a - b) % 360;
  return d > 180 ? 360 - d : d;
}

/**
 * パレットを、隣り合っていて明度が上がり続け、色相が近い並びに区切る。
 * 返り値はスロット番号（0始まり）の配列の配列。
 */
export function detectRamps(palette: Rgb[]): number[][] {
  const lch = palette.map((c) => labToLch(rgbToOklab(c)));
  const ramps: number[][] = [];
  let cur: number[] = [];
  for (let i = 0; i < palette.length; i++) {
    if (cur.length) {
      const p = lch[cur[cur.length - 1]];
      const q = lch[i];
      const grayish = p.C < 0.04 || q.C < 0.04;
      const sameFamily = grayish ? Math.abs(p.C - q.C) < 0.06 : hueDiff(p.h, q.h) < 45;
      if (!(q.L > p.L + 0.01 && sameFamily)) {
        ramps.push(cur);
        cur = [];
      }
    }
    cur.push(i);
  }
  if (cur.length) ramps.push(cur);
  return ramps;
}

/**
 * 値（0=透明, n=palette[n-1]）ごとに、1段暗い値と1段明るい値を返す表。
 * ランプの端やランプに属さない色は、自分自身を返す。
 */
export function shadeTable(palette: Rgb[]): { darker: Uint8Array; lighter: Uint8Array } {
  const darker = new Uint8Array(256);
  const lighter = new Uint8Array(256);
  for (let v = 0; v < 256; v++) {
    darker[v] = v;
    lighter[v] = v;
  }
  for (const ramp of detectRamps(palette)) {
    ramp.forEach((slot, k) => {
      const v = slot + 1;
      darker[v] = (ramp[k - 1] ?? slot) + 1;
      lighter[v] = (ramp[k + 1] ?? slot) + 1;
    });
  }
  return { darker, lighter };
}
