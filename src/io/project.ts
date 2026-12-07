/**
 * 書き出し・保存・読み込み（ブラウザ依存部分）。
 */
import { celKey, TRANSPARENT, type Doc, type Id } from '../core/types';
import { deserializeDoc, serializeDoc, type DocJson } from '../core/document';
import { encodeGif } from './gif';
import { indexImage, type IndexedImage } from './image';

/** 表示中のレイヤーを重ねた1フレーム分の値（0=透明） */
export function flattenFrame(doc: Doc, frameId: Id): Uint8Array {
  const out = new Uint8Array(doc.width * doc.height);
  for (const layer of doc.layers) {
    if (!layer.visible) continue;
    const cel = doc.cels.get(celKey(layer.id, frameId));
    if (!cel) continue;
    for (let i = 0; i < out.length; i++) if (cel[i] !== TRANSPARENT) out[i] = cel[i];
  }
  return out;
}

export function valuesToCanvas(doc: Doc, values: Uint8Array, scale = 1): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = doc.width;
  c.height = doc.height;
  const ctx = c.getContext('2d')!;
  const img = ctx.createImageData(doc.width, doc.height);
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    if (v === TRANSPARENT) continue;
    const rgb = doc.palette[v - 1] ?? 0;
    img.data[i * 4] = rgb >> 16;
    img.data[i * 4 + 1] = (rgb >> 8) & 255;
    img.data[i * 4 + 2] = rgb & 255;
    img.data[i * 4 + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  if (scale === 1) return c;
  const s = document.createElement('canvas');
  s.width = c.width * scale;
  s.height = c.height * scale;
  const sctx = s.getContext('2d')!;
  sctx.imageSmoothingEnabled = false;
  sctx.drawImage(c, 0, 0, s.width, s.height);
  return s;
}

export async function framePng(doc: Doc, frameId: Id, scale: number): Promise<Blob> {
  return canvasBlob(valuesToCanvas(doc, flattenFrame(doc, frameId), scale));
}

/** 横一列のスプライトシート */
export async function spriteSheetPng(doc: Doc, scale: number): Promise<Blob> {
  const sheet = document.createElement('canvas');
  sheet.width = doc.width * scale * doc.frames.length;
  sheet.height = doc.height * scale;
  const ctx = sheet.getContext('2d')!;
  ctx.imageSmoothingEnabled = false;
  doc.frames.forEach((f, i) => ctx.drawImage(valuesToCanvas(doc, flattenFrame(doc, f.id), scale), i * doc.width * scale, 0));
  return canvasBlob(sheet);
}

export function animationGif(doc: Doc, scale: number): Blob {
  const frames = doc.frames.map((f) => ({ pixels: flattenFrame(doc, f.id), delay: f.duration }));
  const bytes = encodeGif(doc.width, doc.height, doc.palette, frames, scale);
  return new Blob([bytes.buffer as ArrayBuffer], { type: 'image/gif' });
}

export function projectBlob(doc: Doc): Blob {
  return new Blob([JSON.stringify(serializeDoc(doc))], { type: 'application/json' });
}

export async function readProject(file: File): Promise<Doc> {
  return deserializeDoc(JSON.parse(await file.text()) as DocJson);
}

export async function readImage(file: File, maxColors = 255): Promise<IndexedImage> {
  const bmp = await createImageBitmap(file);
  if (bmp.width * bmp.height > 1024 * 1024) throw new Error('画像が大きすぎる（1024×1024まで）');
  const c = document.createElement('canvas');
  c.width = bmp.width;
  c.height = bmp.height;
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(bmp, 0, 0);
  const data = ctx.getImageData(0, 0, c.width, c.height).data;
  return indexImage(data, c.width, c.height, maxColors);
}

function canvasBlob(c: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => c.toBlob((b) => (b ? resolve(b) : reject(new Error('PNGにできなかった'))), 'image/png'));
}

/** iPhoneでは共有シート、PCではダウンロード */
export async function saveBlob(blob: Blob, name: string): Promise<void> {
  const file = new File([blob], name, { type: blob.type });
  const touch = matchMedia('(pointer: coarse)').matches;
  if (touch && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file] });
    } catch {
      /* キャンセル */
    }
    return;
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

export function pickFile(accept: string): Promise<File | undefined> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.addEventListener('change', () => resolve(input.files?.[0]));
    input.click();
  });
}
