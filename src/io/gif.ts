/**
 * アニメーションGIFのエンコーダ。
 * dotCom のピクセルはもともとパレット番号（0=透明）なので、そのまま GIF のインデックスになる。
 */

export interface GifFrame {
  /** width*height の値（0=透明, n=palette[n-1]） */
  pixels: Uint8Array;
  /** ミリ秒 */
  delay: number;
}

class ByteWriter {
  private buf: number[] = [];
  byte(b: number): void {
    this.buf.push(b & 255);
  }
  word(w: number): void {
    this.byte(w);
    this.byte(w >> 8);
  }
  bytes(bs: ArrayLike<number>): void {
    for (let i = 0; i < bs.length; i++) this.buf.push(bs[i]);
  }
  ascii(s: string): void {
    for (const ch of s) this.byte(ch.charCodeAt(0));
  }
  toUint8Array(): Uint8Array {
    return new Uint8Array(this.buf);
  }
}

/** GIF の可変長LZW。サブブロック化する前のバイト列を返す */
export function lzwEncode(indices: Uint8Array, minCodeSize: number): Uint8Array {
  const clear = 1 << minCodeSize;
  const eoi = clear + 1;
  const out: number[] = [];
  let cur = 0;
  let curBits = 0;
  let codeSize = minCodeSize + 1;
  const emit = (code: number) => {
    cur |= code << curBits;
    curBits += codeSize;
    while (curBits >= 8) {
      out.push(cur & 255);
      cur >>>= 8;
      curBits -= 8;
    }
  };

  let dict = new Map<number, number>();
  let next = eoi + 1;
  emit(clear);
  if (indices.length === 0) {
    emit(eoi);
    if (curBits > 0) out.push(cur & 255);
    return new Uint8Array(out);
  }
  let prefix = indices[0];
  for (let i = 1; i < indices.length; i++) {
    const k = indices[i];
    const key = (prefix << 8) | k;
    const found = dict.get(key);
    if (found !== undefined) {
      prefix = found;
      continue;
    }
    emit(prefix);
    if (next < 4096) {
      dict.set(key, next++);
      // 次に出すコードが今のビット幅に収まらなくなったら広げる
      if (next > 1 << codeSize && codeSize < 12) codeSize++;
    } else {
      emit(clear);
      dict = new Map();
      next = eoi + 1;
      codeSize = minCodeSize + 1;
    }
    prefix = k;
  }
  emit(prefix);
  emit(eoi);
  if (curBits > 0) out.push(cur & 255);
  return new Uint8Array(out);
}

function upscale(pixels: Uint8Array, w: number, h: number, s: number): Uint8Array {
  if (s === 1) return pixels;
  const W = w * s;
  const out = new Uint8Array(W * h * s);
  for (let y = 0; y < h * s; y++) {
    const sy = Math.floor(y / s);
    for (let x = 0; x < W; x++) out[y * W + x] = pixels[sy * w + Math.floor(x / s)];
  }
  return out;
}

export function encodeGif(width: number, height: number, palette: number[], frames: GifFrame[], scale = 1, loop = true): Uint8Array {
  const W = width * scale;
  const H = height * scale;
  const colors = palette.length + 1; // 0番は透明用
  let bits = 1;
  while (1 << bits < colors) bits++;
  const tableSize = 1 << bits;
  const minCodeSize = Math.max(2, bits);

  const w = new ByteWriter();
  w.ascii('GIF89a');
  w.word(W);
  w.word(H);
  w.byte(0x80 | ((bits - 1) << 4) | (bits - 1)); // グローバルカラーテーブルあり
  w.byte(0); // 背景色
  w.byte(0); // 縦横比
  for (let i = 0; i < tableSize; i++) {
    const c = i === 0 ? 0 : (palette[i - 1] ?? 0);
    w.byte(c >> 16);
    w.byte(c >> 8);
    w.byte(c);
  }
  if (loop && frames.length > 1) {
    w.bytes([0x21, 0xff, 0x0b]);
    w.ascii('NETSCAPE2.0');
    w.bytes([0x03, 0x01]);
    w.word(0); // 無限ループ
    w.byte(0);
  }
  for (const f of frames) {
    // Graphic Control Extension: 毎フレーム消してから描く（透明部分に前のフレームが残らないように）
    w.bytes([0x21, 0xf9, 0x04, (2 << 2) | 1]);
    w.word(Math.max(2, Math.round(f.delay / 10)));
    w.byte(0); // 透明色 = 0番
    w.byte(0);
    // Image Descriptor
    w.byte(0x2c);
    w.word(0);
    w.word(0);
    w.word(W);
    w.word(H);
    w.byte(0);
    w.byte(minCodeSize);
    const data = lzwEncode(upscale(f.pixels, width, height, scale), minCodeSize);
    for (let i = 0; i < data.length; i += 255) {
      const chunk = data.subarray(i, i + 255);
      w.byte(chunk.length);
      w.bytes(chunk);
    }
    w.byte(0);
  }
  w.byte(0x3b);
  return w.toUint8Array();
}
