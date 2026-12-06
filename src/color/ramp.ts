/**
 * ランプ（同系色の明暗の段階）を作る。
 * ドット絵でよく使われる考え方をOKLCHで数値化している:
 * - 明度は知覚的に等間隔
 * - 影は寒色（青紫）側、ハイライトは暖色（黄）側へ色相をずらす
 * - 彩度は真ん中あたりが一番高く、両端で落とす
 */
import type { Rgb } from '../core/types';
import { labToLch, lchToRgbClamped, rgbToOklab } from './oklab';

export interface RampOptions {
  /** 段数（ベース色を含む） */
  steps: number;
  /** ベース色から両端までの明度差（OKLabのL、0-1） */
  lightnessSpan: number;
  /** 両端での色相のずらし量（度） */
  hueShift: number;
  /** 両端での彩度の落とし具合（0 = 落とさない, 1 = 0まで落とす） */
  chromaFalloff: number;
  /** 影側が向かう色相（OKLCHの度）。既定は青紫 */
  shadowHue: number;
  /** ハイライト側が向かう色相。既定は黄 */
  highlightHue: number;
}

export const defaultRampOptions: RampOptions = {
  steps: 5,
  lightnessSpan: 0.32,
  hueShift: 20,
  chromaFalloff: 0.45,
  shadowHue: 285,
  highlightHue: 100,
};

/** a から b へ、最短方向に最大 amount 度だけ回す（行き過ぎない） */
export function rotateHueToward(a: number, b: number, amount: number): number {
  let d = ((b - a + 540) % 360) - 180;
  if (Math.abs(d) > amount) d = Math.sign(d) * amount;
  return (a + d + 360) % 360;
}

/** 暗い順に steps 色を返す。ベース色は真ん中（偶数のときは中央の暗い側）にそのまま入る。 */
export function generateRamp(base: Rgb, opts: Partial<RampOptions> = {}): Rgb[] {
  const o = { ...defaultRampOptions, ...opts };
  const steps = Math.max(1, Math.round(o.steps));
  const b = labToLch(rgbToOklab(base));
  const baseIndex = Math.floor((steps - 1) / 2);
  const darkCount = baseIndex;
  const lightCount = steps - 1 - baseIndex;
  const minL = Math.max(0.08, b.L - o.lightnessSpan);
  const maxL = Math.min(0.98, b.L + o.lightnessSpan);
  // 無彩色に近い色は色相が不安定なので、色相ずらしを弱める
  const hueWeight = Math.min(1, b.C / 0.04);

  const out: Rgb[] = [];
  for (let i = 0; i < steps; i++) {
    if (i === baseIndex) {
      out.push(base);
      continue;
    }
    const dark = i < baseIndex;
    const t = dark ? (baseIndex - i) / darkCount : (i - baseIndex) / lightCount; // 0..1（端で1）
    const L = dark ? b.L + (minL - b.L) * t : b.L + (maxL - b.L) * t;
    const h = rotateHueToward(b.h, dark ? o.shadowHue : o.highlightHue, o.hueShift * t * hueWeight);
    const C = b.C * (1 - o.chromaFalloff * t * t);
    out.push(lchToRgbClamped({ L, C, h }));
  }
  return out;
}
