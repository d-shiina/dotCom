import { celKey, TRANSPARENT, type Doc, type Id } from '../core/types';

export interface View {
  /** 1ドットあたりの画面ピクセル数（CSSピクセル） */
  zoom: number;
  /** キャンバス左上の画面座標（CSSピクセル） */
  ox: number;
  oy: number;
}

export interface Preview {
  layerId: Id;
  /** index(y*w+x) -> 値 */
  pixels: Map<number, number>;
}

/** ドキュメント解像度のオフスクリーンキャンバス */
class Layer2D {
  canvas = document.createElement('canvas');
  ctx = this.canvas.getContext('2d')!;
  image = new ImageData(1, 1);

  ensure(w: number, h: number): void {
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
      this.image = new ImageData(w, h);
    }
  }
}

function composite(doc: Doc, frameId: Id, target: Layer2D, preview?: Preview, tint?: [number, number, number]): void {
  target.ensure(doc.width, doc.height);
  const data = target.image.data;
  data.fill(0);
  const n = doc.width * doc.height;
  for (const layer of doc.layers) {
    if (!layer.visible) continue;
    const cel = doc.cels.get(celKey(layer.id, frameId));
    const pv = preview && preview.layerId === layer.id ? preview.pixels : undefined;
    if (!cel && !pv) continue;
    for (let i = 0; i < n; i++) {
      let v = cel ? cel[i] : TRANSPARENT;
      if (pv) {
        const p = pv.get(i);
        if (p !== undefined) v = p;
      }
      const j = i * 4;
      if (v === TRANSPARENT) {
        // プレビューで消したところは、下のレイヤーが見えるよう何もしない
        continue;
      }
      const rgb = doc.palette[v - 1];
      if (rgb === undefined) continue;
      if (tint) {
        data[j] = tint[0];
        data[j + 1] = tint[1];
        data[j + 2] = tint[2];
      } else {
        data[j] = (rgb >> 16) & 255;
        data[j + 1] = (rgb >> 8) & 255;
        data[j + 2] = rgb & 255;
      }
      data[j + 3] = 255;
    }
  }
  target.ctx.putImageData(target.image, 0, 0);
}

export class Renderer {
  private main = new Layer2D();
  private prev = new Layer2D();
  private next = new Layer2D();
  private screen: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private onionReady = false;

  constructor(screen: HTMLCanvasElement) {
    this.screen = screen;
    this.ctx = screen.getContext('2d')!;
  }

  composite(doc: Doc, frameId: Id, preview?: Preview, onion = false): void {
    composite(doc, frameId, this.main, preview);
    this.onionReady = false;
    if (onion && doc.frames.length > 1) {
      const i = doc.frames.findIndex((f) => f.id === frameId);
      const n = doc.frames.length;
      composite(doc, doc.frames[(i - 1 + n) % n].id, this.prev, undefined, [230, 70, 90]);
      composite(doc, doc.frames[(i + 1) % n].id, this.next, undefined, [60, 140, 240]);
      this.onionReady = true;
    }
  }

  /** 画面のサイズに合わせて、描く準備をした context を返す */
  begin(): CanvasRenderingContext2D {
    const dpr = window.devicePixelRatio || 1;
    const cw = this.screen.clientWidth;
    const ch = this.screen.clientHeight;
    if (this.screen.width !== Math.round(cw * dpr) || this.screen.height !== Math.round(ch * dpr)) {
      this.screen.width = Math.round(cw * dpr);
      this.screen.height = Math.round(ch * dpr);
    }
    const ctx = this.ctx;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cw, ch);
    return ctx;
  }

  drawDoc(doc: Doc, view: View, showGrid: boolean): void {
    const ctx = this.ctx;
    const w = doc.width * view.zoom;
    const h = doc.height * view.zoom;

    // 影
    ctx.fillStyle = 'rgba(0,0,0,0.35)';
    ctx.fillRect(view.ox + 3, view.oy + 3, w, h);

    // 透明部分の市松模様（ドット絵が読めるよう、ドット単位に合わせる）
    const cell = view.zoom >= 8 ? view.zoom : Math.max(4, view.zoom * Math.ceil(8 / view.zoom));
    ctx.save();
    ctx.beginPath();
    ctx.rect(view.ox, view.oy, w, h);
    ctx.clip();
    ctx.fillStyle = '#d9dbe0';
    ctx.fillRect(view.ox, view.oy, w, h);
    ctx.fillStyle = '#c4c7ce';
    for (let y = 0; y * cell < h; y++) {
      for (let x = y % 2; x * cell < w; x += 2) ctx.fillRect(view.ox + x * cell, view.oy + y * cell, cell, cell);
    }
    ctx.imageSmoothingEnabled = false;
    if (this.onionReady) {
      ctx.globalAlpha = 0.28;
      ctx.drawImage(this.prev.canvas, view.ox, view.oy, w, h);
      ctx.drawImage(this.next.canvas, view.ox, view.oy, w, h);
      ctx.globalAlpha = 1;
    }
    ctx.drawImage(this.main.canvas, view.ox, view.oy, w, h);

    if (showGrid && view.zoom >= 6) {
      ctx.strokeStyle = 'rgba(20,22,30,0.14)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let x = 1; x < doc.width; x++) {
        const sx = Math.round(view.ox + x * view.zoom) + 0.5;
        ctx.moveTo(sx, view.oy);
        ctx.lineTo(sx, view.oy + h);
      }
      for (let y = 1; y < doc.height; y++) {
        const sy = Math.round(view.oy + y * view.zoom) + 0.5;
        ctx.moveTo(view.ox, sy);
        ctx.lineTo(view.ox + w, sy);
      }
      ctx.stroke();
      // 8ドットごとの補助線
      if (view.zoom >= 10) {
        ctx.strokeStyle = 'rgba(20,22,30,0.28)';
        ctx.beginPath();
        for (let x = 8; x < doc.width; x += 8) {
          const sx = Math.round(view.ox + x * view.zoom) + 0.5;
          ctx.moveTo(sx, view.oy);
          ctx.lineTo(sx, view.oy + h);
        }
        for (let y = 8; y < doc.height; y += 8) {
          const sy = Math.round(view.oy + y * view.zoom) + 0.5;
          ctx.moveTo(view.ox, sy);
          ctx.lineTo(view.ox + w, sy);
        }
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  /** 合成済みの1枚（サムネイルやプレビュー用） */
  get canvas(): HTMLCanvasElement {
    return this.main.canvas;
  }
}

/** タイムラインのサムネイル用に1セルを小さなキャンバスへ描く */
export function drawCelThumb(target: HTMLCanvasElement, doc: Doc, cel: Uint8Array | undefined): void {
  const ctx = target.getContext('2d')!;
  target.width = doc.width;
  target.height = doc.height;
  if (!cel) return;
  const img = ctx.createImageData(doc.width, doc.height);
  for (let i = 0; i < cel.length; i++) {
    const v = cel[i];
    if (v === TRANSPARENT) continue;
    const rgb = doc.palette[v - 1] ?? 0;
    img.data[i * 4] = rgb >> 16;
    img.data[i * 4 + 1] = (rgb >> 8) & 255;
    img.data[i * 4 + 2] = rgb & 255;
    img.data[i * 4 + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
}
