import { generateRamp } from '../color/ramp';
import type { Rgb } from '../core/types';

/** 初期パレット。色エンジンのランプ生成で作る */
export function defaultPalette(): Rgb[] {
  return [
    ...generateRamp(0x6f6d80, { steps: 5, lightnessSpan: 0.4, hueShift: 10 }),
    ...generateRamp(0xc8483c, { steps: 4 }),
    ...generateRamp(0xd9a066, { steps: 4 }),
    ...generateRamp(0x4f9a48, { steps: 4 }),
    ...generateRamp(0x3f6fb8, { steps: 4 }),
  ];
}
