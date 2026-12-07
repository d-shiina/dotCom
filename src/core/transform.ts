/**
 * 全体に及ぶ変更を ContentSnapshot として計算する（純粋関数）。
 * 結果は replaceContent 操作に包んで commit する。
 */
import { deltaE } from '../color/oklab';
import { captureContent, decodeCel, encodeCel } from './document';
import { TRANSPARENT, type ContentSnapshot, type Doc } from './types';

/** anchor: 0..1 で、余白をどちらに付けるか（0 = 左/上に寄せる, 0.5 = 中央） */
export function resizeCanvas(doc: Doc, width: number, height: number, ax = 0.5, ay = 0.5): ContentSnapshot {
  const snap = captureContent(doc);
  const dx = Math.round((width - doc.width) * ax);
  const dy = Math.round((height - doc.height) * ay);
  const cels: Record<string, string> = {};
  for (const [key, b64] of Object.entries(snap.cels)) {
    const src = decodeCel(b64);
    const dst = new Uint8Array(width * height);
    for (let y = 0; y < doc.height; y++) {
      const ty = y + dy;
      if (ty < 0 || ty >= height) continue;
      for (let x = 0; x < doc.width; x++) {
        const tx = x + dx;
        if (tx < 0 || tx >= width) continue;
        dst[ty * width + tx] = src[y * doc.width + x];
      }
    }
    cels[key] = encodeCel(dst);
  }
  return { width, height, palette: snap.palette, cels };
}

/** スロット番号の付け替え。map[旧値] = 新値（値は 0=透明, n=palette[n-1]） */
function remap(doc: Doc, palette: number[], map: Uint8Array): ContentSnapshot {
  const snap = captureContent(doc);
  const cels: Record<string, string> = {};
  for (const [key, b64] of Object.entries(snap.cels)) {
    const cel = decodeCel(b64);
    for (let i = 0; i < cel.length; i++) cel[i] = map[cel[i]];
    cels[key] = encodeCel(cel);
  }
  return { width: doc.width, height: doc.height, palette, cels };
}

/** パレットの色を並べ替える（絵は変わらない） */
export function movePaletteSlot(doc: Doc, from: number, to: number): ContentSnapshot {
  const order = doc.palette.map((_, i) => i);
  const [moved] = order.splice(from, 1);
  order.splice(to, 0, moved);
  const map = new Uint8Array(256);
  order.forEach((oldSlot, newSlot) => (map[oldSlot + 1] = newSlot + 1));
  return remap(doc, order.map((i) => doc.palette[i]), map);
}

/** 色を削除する。その色で描いた部分は、見た目が一番近い色に置き換える */
export function removePaletteSlot(doc: Doc, slot: number): ContentSnapshot {
  const palette = doc.palette.filter((_, i) => i !== slot);
  const map = new Uint8Array(256);
  for (let i = 0; i < doc.palette.length; i++) {
    if (i < slot) map[i + 1] = i + 1;
    else if (i > slot) map[i + 1] = i;
  }
  if (palette.length) {
    let best = 0;
    let bestD = Infinity;
    palette.forEach((c, i) => {
      const d = deltaE(c, doc.palette[slot]);
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    });
    map[slot + 1] = best + 1;
  } else {
    map[slot + 1] = TRANSPARENT;
  }
  return remap(doc, palette, map);
}

/** 2つの色を1つにまとめる（b を a に寄せて b を削除） */
export function mergePaletteSlots(doc: Doc, keep: number, drop: number): ContentSnapshot {
  const palette = doc.palette.filter((_, i) => i !== drop);
  const map = new Uint8Array(256);
  for (let i = 0; i < doc.palette.length; i++) {
    const shifted = i < drop ? i + 1 : i;
    map[i + 1] = shifted;
  }
  map[drop + 1] = keep < drop ? keep + 1 : keep;
  return remap(doc, palette, map);
}
