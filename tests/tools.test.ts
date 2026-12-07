import { describe, expect, it } from 'vitest';
import { suggestAa } from '../src/color/aa';
import { generateRamp } from '../src/color/ramp';
import { detectRamps, shadeTable } from '../src/color/shading';
import { brushOffsets, ellipsePoints, floodFill, mirror, rectPoints } from '../src/core/raster';

describe('raster', () => {
  it('ブラシサイズ', () => {
    expect(brushOffsets(1)).toHaveLength(1);
    expect(brushOffsets(2)).toHaveLength(4);
    expect(brushOffsets(3)).toHaveLength(9);
    expect(brushOffsets(4)).toHaveLength(12); // 4x4の角を落とした円
  });

  it('矩形の輪郭', () => {
    expect(rectPoints(0, 0, 2, 2, false)).toHaveLength(8);
    expect(rectPoints(0, 0, 2, 2, true)).toHaveLength(9);
  });

  it('楕円は上下左右対称で輪郭がつながる', () => {
    const pts = ellipsePoints(0, 0, 9, 7, false);
    const set = new Set(pts.map(([x, y]) => `${x},${y}`));
    for (const [x, y] of pts) {
      expect(set.has(`${9 - x},${y}`)).toBe(true);
      expect(set.has(`${x},${7 - y}`)).toBe(true);
      // 8近傍に別の輪郭点がある
      let n = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if ((dx || dy) && set.has(`${x + dx},${y + dy}`)) n++;
      expect(n).toBeGreaterThanOrEqual(2);
    }
  });

  it('シンメトリー', () => {
    expect(mirror([[0, 0]], 4, 4, { x: true, y: true })).toEqual([[0, 0], [3, 0], [0, 3], [3, 3]]);
  });

  it('塗りつぶし', () => {
    const cel = new Uint8Array([0, 1, 0, 0, 1, 0, 1, 1, 0]);
    expect(floodFill(cel, 3, 3, 0, 0).sort()).toEqual([0, 3]);
    expect(floodFill(cel, 3, 3, 0, 0, false)).toHaveLength(5);
  });
});

describe('shading', () => {
  it('生成したランプを1本のランプとして見つける', () => {
    const pal = [...generateRamp(0xc8483c, { steps: 4 }), ...generateRamp(0x3f6fb8, { steps: 4 })];
    expect(detectRamps(pal)).toEqual([[0, 1, 2, 3], [4, 5, 6, 7]]);
    const t = shadeTable(pal);
    expect(t.lighter[1]).toBe(2);
    expect(t.lighter[4]).toBe(4);
    expect(t.darker[5]).toBe(5);
  });
});

describe('aa', () => {
  it('段差の内側の角に中間色を提案する', () => {
    // 1=黒(線) 2=白(背景) 3=灰(中間)
    const pal = [0x000000, 0xffffff, 0x777777];
    const w = 4;
    const cel = new Uint8Array([
      2, 2, 2, 2,
      2, 2, 1, 1,
      1, 1, 1, 2,
      2, 2, 2, 2,
    ]);
    const s = suggestAa(cel, w, 4, pal);
    expect(s).toContainEqual({ x: 1, y: 1, value: 3, before: 2 });
  });
});
