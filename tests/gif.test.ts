import { describe, expect, it } from 'vitest';
import { lzwEncode } from '../src/io/gif';

/** テスト用の GIF LZW デコーダ */
function lzwDecode(data: Uint8Array, minCodeSize: number): number[] {
  const clear = 1 << minCodeSize;
  const eoi = clear + 1;
  let codeSize = minCodeSize + 1;
  let dict: number[][] = [];
  const reset = () => {
    dict = [];
    for (let i = 0; i < clear; i++) dict[i] = [i];
    dict[clear] = [];
    dict[eoi] = [];
    codeSize = minCodeSize + 1;
  };
  reset();
  const out: number[] = [];
  let bitPos = 0;
  let prev: number[] | null = null;
  for (;;) {
    let code = 0;
    for (let i = 0; i < codeSize; i++) {
      const byte = data[(bitPos + i) >> 3];
      code |= ((byte >> ((bitPos + i) & 7)) & 1) << i;
    }
    bitPos += codeSize;
    if (code === clear) {
      reset();
      prev = null;
      continue;
    }
    if (code === eoi) break;
    let entry: number[];
    if (code < dict.length) entry = dict[code];
    else entry = [...prev!, prev![0]];
    out.push(...entry);
    if (prev) dict.push([...prev, entry[0]]);
    prev = entry;
    if (dict.length === 1 << codeSize && codeSize < 12) codeSize++;
  }
  return out;
}

describe('gif lzw', () => {
  it('ランダムなデータを往復できる（辞書のリセットを含む）', () => {
    let seed = 7;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) % 200);
    const input = new Uint8Array(40000).map(() => rnd());
    expect(lzwDecode(lzwEncode(input, 8), 8)).toEqual([...input]);
  });

  it('同じ値の繰り返しと小さな色数', () => {
    const input = new Uint8Array(5000).map((_, i) => (i % 97 < 60 ? 1 : i % 3));
    expect(lzwDecode(lzwEncode(input, 2), 2)).toEqual([...input]);
  });
});
