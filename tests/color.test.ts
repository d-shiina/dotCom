import { describe, expect, it } from 'vitest';
import { findNearDuplicates } from '../src/color/diagnose';
import { labToLch, oklabToRgb, rgbToOklab } from '../src/color/oklab';
import { generateRamp, rotateHueToward } from '../src/color/ramp';

describe('oklab', () => {
  it('往復で色が変わらない', () => {
    for (const c of [0x000000, 0xffffff, 0xc8483c, 0x3f6fb8, 0x123456]) expect(oklabToRgb(rgbToOklab(c))).toBe(c);
  });
});

describe('ramp', () => {
  it('ベース色を含み、暗い順に並ぶ', () => {
    const base = 0xc8483c;
    const ramp = generateRamp(base, { steps: 5 });
    expect(ramp).toHaveLength(5);
    expect(ramp[2]).toBe(base);
    const L = ramp.map((c) => rgbToOklab(c).L);
    for (let i = 1; i < L.length; i++) expect(L[i]).toBeGreaterThan(L[i - 1]);
  });

  it('影は青紫側、ハイライトは黄側に色相がずれる', () => {
    const base = 0x4f9a48; // 緑（OKLCHで140度前後）
    const ramp = generateRamp(base, { steps: 3, hueShift: 20 });
    const h = ramp.map((c) => labToLch(rgbToOklab(c)).h);
    expect(h[0]).toBeGreaterThan(h[1]); // 285度の方向へ
    expect(h[2]).toBeLessThan(h[1]); // 100度の方向へ
  });

  it('色相は行き過ぎない', () => {
    expect(rotateHueToward(10, 20, 30)).toBe(20);
    expect(rotateHueToward(350, 10, 5)).toBe(355);
  });
});

describe('diagnose', () => {
  it('似すぎた色を見つける', () => {
    const issues = findNearDuplicates([0x808080, 0x818181, 0xff0000]);
    expect(issues).toHaveLength(1);
  });
});
