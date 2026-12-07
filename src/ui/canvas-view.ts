/**
 * キャンバス: 表示、拡大・移動、ペン・指・マウスの入力、重ね描き（選択範囲など）。
 */
import { hex } from '../color/oklab';
import { brushOffsets } from '../core/raster';
import type { Point } from '../core/stroke';
import { Renderer, type View } from '../render/renderer';
import type { Editor } from './editor';

/** 精密モードで、指よりどれだけ上を描くか（CSSピクセル） */
const PRECISE_OFFSET = 64;

interface PointerInfo {
  x: number;
  y: number;
  type: string;
}

export class CanvasView {
  readonly el: HTMLCanvasElement;
  private renderer: Renderer;
  private view: View = { zoom: 8, ox: 0, oy: 0 };
  private zoomF = 8;
  private pointers = new Map<number, PointerInfo>();
  private gesture?: { maxPointers: number; start: number; moved: boolean; dist: number; cx: number; cy: number };
  private pan?: { x: number; y: number };
  private spaceDown = false;
  /** 精密モードで描いている点（画面座標） */
  private touchCursor: { x: number; y: number } | null = null;
  private frame = 0;
  private fitted = false;
  onZoom?: (zoom: number) => void;

  private editor: Editor;

  constructor(editor: Editor) {
    this.editor = editor;
    this.el = document.createElement('canvas');
    this.el.className = 'stage';
    this.el.setAttribute('aria-label', 'キャンバス');
    this.renderer = new Renderer(this.el);
    this.bind();
    editor.subscribe(() => this.invalidate());
    let last = { w: 0, h: 0 };
    new ResizeObserver(() => {
      const w = this.el.clientWidth;
      const h = this.el.clientHeight;
      if (!w || !h) return;
      if (!this.fitted) {
        this.fit();
        this.fitted = true;
      } else if (last.w) {
        this.view.ox += (w - last.w) / 2;
        this.view.oy += (h - last.h) / 2;
      }
      last = { w, h };
      this.invalidate(false);
    }).observe(this.el);
  }

  get zoom(): number {
    return this.view.zoom;
  }

  /** 次のフレームで描き直す（合成は毎回行う。小さなキャンバス向けの単純な作り） */
  invalidate(_composite = true): void {
    if (this.frame) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      this.draw();
    });
  }

  fit(): void {
    const w = this.el.clientWidth;
    const h = this.el.clientHeight;
    const d = this.editor.doc;
    const zoom = Math.max(1, Math.floor(Math.min((w - 32) / d.width, (h - 32) / d.height)));
    this.zoomF = zoom;
    this.view = { zoom, ox: Math.round((w - d.width * zoom) / 2), oy: Math.round((h - d.height * zoom) / 2) };
    this.onZoom?.(zoom);
    this.invalidate(false);
  }

  zoomBy(factor: number, sx = this.el.clientWidth / 2, sy = this.el.clientHeight / 2): void {
    this.zoomF = Math.min(96, Math.max(1, this.zoomF * factor));
    this.applyZoom(sx, sy);
  }

  /** 拡大率は整数にそろえる（ドットの大きさが揃うように） */
  private applyZoom(sx: number, sy: number): void {
    const z = Math.max(1, Math.round(this.zoomF));
    if (z === this.view.zoom) return;
    const k = z / this.view.zoom;
    this.view = { zoom: z, ox: Math.round(sx - (sx - this.view.ox) * k), oy: Math.round(sy - (sy - this.view.oy) * k) };
    this.onZoom?.(z);
    this.invalidate(false);
  }

  private toDoc(clientX: number, clientY: number): Point {
    const r = this.el.getBoundingClientRect();
    return [Math.floor((clientX - r.left - this.view.ox) / this.view.zoom), Math.floor((clientY - r.top - this.view.oy) / this.view.zoom)];
  }

  /** 精密モードのタッチなら指より上の点を返す */
  private drawPoint(e: PointerEvent): { x: number; y: number } {
    if (e.pointerType === 'touch' && this.editor.precise) return { x: e.clientX, y: e.clientY - PRECISE_OFFSET };
    return { x: e.clientX, y: e.clientY };
  }

  private bind(): void {
    const c = this.el;
    c.addEventListener('pointerdown', (e) => {
      c.setPointerCapture(e.pointerId);
      this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY, type: e.pointerType });
      const n = this.pointers.size;
      const wantsPan = e.pointerType === 'mouse' && (e.button === 1 || this.spaceDown);
      if (wantsPan) {
        this.pan = { x: e.clientX, y: e.clientY };
        return;
      }
      if (n >= 2) {
        // 2本目の指が来たら描きかけを捨ててジェスチャーへ
        if (this.editor.stroking) this.editor.cancelStroke();
        this.touchCursor = null;
        if (!this.gesture) this.gesture = { maxPointers: n, start: performance.now(), moved: false, dist: 0, cx: 0, cy: 0 };
        this.gesture.maxPointers = Math.max(this.gesture.maxPointers, n);
        this.resetGesture();
        return;
      }
      if (this.gesture) return;
      const p = this.drawPoint(e);
      if (e.pointerType === 'touch' && this.editor.precise) this.touchCursor = p;
      const which = e.pointerType === 'mouse' && e.button === 2 ? 'secondary' : 'primary';
      this.editor.pointerDown(this.toDoc(p.x, p.y), which);
    });

    c.addEventListener('pointermove', (e) => {
      const info = this.pointers.get(e.pointerId);
      if (!info) {
        // ホバー（マウス・ペン）
        if (e.pointerType !== 'touch') {
          this.editor.hover = this.toDoc(e.clientX, e.clientY);
          this.invalidate(false);
        }
        return;
      }
      info.x = e.clientX;
      info.y = e.clientY;
      if (this.pan) {
        this.view.ox += e.clientX - this.pan.x;
        this.view.oy += e.clientY - this.pan.y;
        this.pan = { x: e.clientX, y: e.clientY };
        this.invalidate(false);
        return;
      }
      if (this.gesture) {
        this.updateGesture();
        return;
      }
      if (e.pointerType !== 'touch') this.editor.hover = this.toDoc(e.clientX, e.clientY);
      const events = e.getCoalescedEvents?.() ?? [e];
      for (const ev of events.length ? events : [e]) {
        const p = this.drawPoint(ev);
        if (ev.pointerType === 'touch' && this.editor.precise) this.touchCursor = p;
        this.editor.pointerMove(this.toDoc(p.x, p.y));
      }
      this.invalidate(false);
    });

    const end = (e: PointerEvent, cancelled = false) => {
      if (!this.pointers.delete(e.pointerId)) return;
      if (this.pan) {
        this.pan = undefined;
        return;
      }
      if (this.gesture) {
        if (this.pointers.size === 0) {
          const g = this.gesture;
          this.gesture = undefined;
          const quick = performance.now() - g.start < 320 && !g.moved;
          if (quick && g.maxPointers === 2) this.editor.undo();
          else if (quick && g.maxPointers >= 3) this.editor.redo();
        } else this.resetGesture();
        return;
      }
      this.touchCursor = null;
      if (cancelled) this.editor.cancelStroke();
      else this.editor.pointerUp();
    };
    c.addEventListener('pointerup', (e) => end(e));
    c.addEventListener('pointercancel', (e) => end(e, true));
    c.addEventListener('pointerleave', (e) => {
      if (e.pointerType !== 'touch' && !this.pointers.has(e.pointerId)) {
        this.editor.hover = null;
        this.invalidate(false);
      }
    });
    c.addEventListener('contextmenu', (e) => e.preventDefault());
    c.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        const r = c.getBoundingClientRect();
        const sx = e.clientX - r.left;
        const sy = e.clientY - r.top;
        const trackpadPan = !e.ctrlKey && (Math.abs(e.deltaX) > 0.5 || e.deltaMode === 0) && Math.abs(e.deltaY) < 40 && !Number.isInteger(e.deltaY);
        if (trackpadPan || e.shiftKey) {
          this.view.ox -= e.shiftKey ? e.deltaY : e.deltaX;
          this.view.oy -= e.shiftKey ? 0 : e.deltaY;
          this.invalidate(false);
          return;
        }
        this.zoomBy(Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0025)), sx, sy);
      },
      { passive: false },
    );
    window.addEventListener('keydown', (e) => {
      if (e.code === 'Space' && !(e.target as HTMLElement).closest('input, textarea')) {
        this.spaceDown = true;
        this.el.classList.add('panning');
        e.preventDefault();
      }
    });
    window.addEventListener('keyup', (e) => {
      if (e.code === 'Space') {
        this.spaceDown = false;
        this.el.classList.remove('panning');
      }
    });
  }

  private gestureCenter(): { cx: number; cy: number; dist: number } {
    const ps = [...this.pointers.values()];
    const cx = ps.reduce((s, p) => s + p.x, 0) / ps.length;
    const cy = ps.reduce((s, p) => s + p.y, 0) / ps.length;
    const dist = ps.length >= 2 ? Math.hypot(ps[0].x - ps[1].x, ps[0].y - ps[1].y) : 0;
    return { cx, cy, dist };
  }

  private resetGesture(): void {
    if (this.gesture) Object.assign(this.gesture, this.gestureCenter());
  }

  private updateGesture(): void {
    const g = this.gesture!;
    const { cx, cy, dist } = this.gestureCenter();
    if (Math.hypot(cx - g.cx, cy - g.cy) > 8 || Math.abs(dist - g.dist) > 8) g.moved = true;
    if (!g.moved) return;
    const r = this.el.getBoundingClientRect();
    this.view.ox += cx - g.cx;
    this.view.oy += cy - g.cy;
    if (g.dist > 0 && dist > 0) {
      this.zoomF = Math.min(96, Math.max(1, this.zoomF * (dist / g.dist)));
      this.applyZoom(cx - r.left, cy - r.top);
    }
    g.cx = cx;
    g.cy = cy;
    g.dist = dist;
    this.invalidate(false);
  }

  // ---------- 描画 ----------

  private draw(): void {
    const ed = this.editor;
    const doc = ed.doc;
    // プレビューがあるときは毎回合成し直す（ストローク中）
    this.renderer.composite(doc, ed.frameId, ed.preview ? { layerId: ed.layerId, pixels: ed.preview } : undefined, ed.onion && !ed.playing);
    const ctx = this.renderer.begin();
    this.renderer.drawDoc(doc, this.view, ed.showGrid && !ed.playing);
    const { zoom, ox, oy } = this.view;
    const W = doc.width * zoom;
    const H = doc.height * zoom;

    // シンメトリーの軸
    if (ed.symmetry.x || ed.symmetry.y) {
      ctx.save();
      ctx.strokeStyle = 'rgba(245,184,61,0.9)';
      ctx.setLineDash([6, 4]);
      ctx.lineWidth = 1;
      ctx.beginPath();
      if (ed.symmetry.x) {
        const x = Math.round(ox + W / 2) + 0.5;
        ctx.moveTo(x, oy - 8);
        ctx.lineTo(x, oy + H + 8);
      }
      if (ed.symmetry.y) {
        const y = Math.round(oy + H / 2) + 0.5;
        ctx.moveTo(ox - 8, y);
        ctx.lineTo(ox + W + 8, y);
      }
      ctx.stroke();
      ctx.restore();
    }

    // AAアシストの提案
    if (ed.aa.length) {
      const s = Math.max(3, Math.floor(zoom * 0.5));
      for (const a of ed.aa) {
        const x = ox + a.x * zoom + (zoom - s) / 2;
        const y = oy + a.y * zoom + (zoom - s) / 2;
        ctx.fillStyle = hex(doc.palette[a.value - 1]);
        ctx.fillRect(x, y, s, s);
        ctx.strokeStyle = '#fff';
        ctx.lineWidth = 1;
        ctx.strokeRect(Math.round(x) - 0.5, Math.round(y) - 0.5, s + 1, s + 1);
      }
    }

    // 選択範囲（移動中はずらして表示）
    const sel = ed.selection;
    if (sel) {
      const [dx, dy] = ed.selectionOffset ?? [0, 0];
      const x = Math.round(ox + (sel.x + dx) * zoom) + 0.5;
      const y = Math.round(oy + (sel.y + dy) * zoom) + 0.5;
      const w = sel.w * zoom - 1;
      const h = sel.h * zoom - 1;
      ctx.save();
      ctx.lineWidth = 1;
      ctx.strokeStyle = '#000';
      ctx.strokeRect(x, y, w, h);
      ctx.setLineDash([4, 4]);
      ctx.strokeStyle = '#fff';
      ctx.strokeRect(x, y, w, h);
      ctx.restore();
    }

    // ブラシの輪郭（ホバー中、または精密モードで描いている点）
    let cursor: Point | null = ed.hover;
    if (this.touchCursor) cursor = this.toDoc(this.touchCursor.x, this.touchCursor.y);
    const brushTools = ['pencil', 'eraser', 'shade', 'line'];
    if (cursor && !ed.playing) {
      const size = brushTools.includes(ed.tool) ? ed.brushSize : 1;
      ctx.save();
      ctx.lineWidth = 1;
      for (const [bx, by] of brushOffsets(size)) {
        const x = Math.round(ox + (cursor[0] + bx) * zoom) + 0.5;
        const y = Math.round(oy + (cursor[1] + by) * zoom) + 0.5;
        ctx.strokeStyle = 'rgba(0,0,0,0.55)';
        ctx.strokeRect(x, y, zoom - 1, zoom - 1);
        ctx.strokeStyle = 'rgba(255,255,255,0.75)';
        ctx.strokeRect(x + 1, y + 1, zoom - 3, zoom - 3);
      }
      ctx.restore();
    }
    // 精密モードの照準（指の位置から上へ線を引く）
    if (this.touchCursor) {
      const r = this.el.getBoundingClientRect();
      const x = this.touchCursor.x - r.left;
      const y = this.touchCursor.y - r.top;
      ctx.save();
      ctx.strokeStyle = 'rgba(245,184,61,0.9)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(x, y + 12);
      ctx.lineTo(x, y + PRECISE_OFFSET - 20);
      ctx.moveTo(x - 10, y);
      ctx.lineTo(x - 4, y);
      ctx.moveTo(x + 4, y);
      ctx.lineTo(x + 10, y);
      ctx.stroke();
      ctx.restore();
    }
  }
}
