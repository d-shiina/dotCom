import { celKey, TRANSPARENT, type Doc, type Id } from '../core/types';

export interface View {
  /** 1ドットあたりの画面ピクセル数 */
  zoom: number;
  /** キャンバス左上の画面座標（CSSピクセル） */
  ox: number;
  oy: number;
}

export interface Preview {
  layerId: Id;
  /** index(y*w+x) -> スロット番号 */
  pixels: Map<number, number>;
}

/**
 * ドキュメントを合成して画面に描く。
 * 合成はドキュメント解像度のオフスクリーンで行い、拡大はブラウザに任せる（ぼかしなし）。
 */
export class Renderer {
  private off: HTMLCanvasElement;
  private offCtx: CanvasRenderingContext2D;
  private image: ImageData;
  private screen: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;

  constructor(screen: HTMLCanvasElement) {
    this.screen = screen;
    this.ctx = screen.getContext('2d')!;
    this.off = document.createElement('canvas');
    this.offCtx = this.off.getContext('2d')!;
    this.image = new ImageData(1, 1);
  }

  composite(doc: Doc, frameId: Id, preview?: Preview): void {
    if (this.off.width !== doc.width || this.off.height !== doc.height) {
      this.off.width = doc.width;
      this.off.height = doc.height;
      this.image = new ImageData(doc.width, doc.height);
    }
    const data = this.image.data;
    data.fill(0);
    const pal = doc.palette;
    for (const layer of doc.layers) {
      if (!layer.visible) continue;
      const cel = doc.cels.get(celKey(layer.id, frameId));
      const pv = preview && preview.layerId === layer.id ? preview.pixels : undefined;
      if (!cel && !pv) continue;
      const n = doc.width * doc.height;
      for (let i = 0; i < n; i++) {
        let v = cel ? cel[i] : TRANSPARENT;
        if (pv) {
          const p = pv.get(i);
          if (p !== undefined) v = p;
        }
        if (v === TRANSPARENT) continue;
        const rgb = pal[v - 1];
        if (rgb === undefined) continue;
        const j = i * 4;
        data[j] = (rgb >> 16) & 255;
        data[j + 1] = (rgb >> 8) & 255;
        data[j + 2] = rgb & 255;
        data[j + 3] = 255;
      }
    }
    this.offCtx.putImageData(this.image, 0, 0);
  }

  draw(doc: Doc, view: View, showGrid: boolean): void {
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

    const w = doc.width * view.zoom;
    const h = doc.height * view.zoom;
    // 透明部分の市松模様
    const cell = Math.max(4, view.zoom * 2);
    ctx.save();
    ctx.beginPath();
    ctx.rect(view.ox, view.oy, w, h);
    ctx.clip();
    ctx.fillStyle = '#e6e6e6';
    ctx.fillRect(view.ox, view.oy, w, h);
    ctx.fillStyle = '#cfcfcf';
    for (let y = 0; y * cell < h; y++) {
      for (let x = (y % 2); x * cell < w; x += 2) {
        ctx.fillRect(view.ox + x * cell, view.oy + y * cell, cell, cell);
      }
    }
    ctx.restore();

    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(this.off, view.ox, view.oy, w, h);

    if (showGrid && view.zoom >= 8) {
      ctx.strokeStyle = 'rgba(0,0,0,0.12)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let x = 0; x <= doc.width; x++) {
        const sx = Math.round(view.ox + x * view.zoom) + 0.5;
        ctx.moveTo(sx, view.oy);
        ctx.lineTo(sx, view.oy + h);
      }
      for (let y = 0; y <= doc.height; y++) {
        const sy = Math.round(view.oy + y * view.zoom) + 0.5;
        ctx.moveTo(view.ox, sy);
        ctx.lineTo(view.ox + w, sy);
      }
      ctx.stroke();
    }
    ctx.strokeStyle = 'rgba(0,0,0,0.35)';
    ctx.strokeRect(view.ox - 0.5, view.oy - 0.5, w + 1, h + 1);
  }

  /** PNG用。ドキュメント解像度の合成結果を返す */
  get canvas(): HTMLCanvasElement {
    return this.off;
  }
}
