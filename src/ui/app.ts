import { diagnose } from '../color/diagnose';
import { hex, parseHex } from '../color/oklab';
import { defaultRampOptions, generateRamp, type RampOptions } from '../color/ramp';
import { createDoc, deserializeDoc, getCel, newId, serializeDoc, type DocJson } from '../core/document';
import { Session } from '../core/session';
import { line, pushPixelPerfect, type Point } from '../core/stroke';
import { celKey, TRANSPARENT, type Doc, type Id, type PixelChange } from '../core/types';
import { Renderer, type Preview, type View } from '../render/renderer';
import { defaultPalette } from './defaults';

type Tool = 'pen' | 'eraser' | 'fill' | 'picker';

const STORAGE_DOC = 'dotcom.doc';
const STORAGE_AUTHOR = 'dotcom.author';

const TOOL_LABELS: Record<Tool, string> = { pen: 'ペン', eraser: '消しゴム', fill: '塗り', picker: 'スポイト' };

interface PointerInfo {
  x: number;
  y: number;
  sx: number;
  sy: number;
}

function loadAuthor(): string {
  try {
    let a = localStorage.getItem(STORAGE_AUTHOR);
    if (!a) {
      a = newId().slice(0, 8);
      localStorage.setItem(STORAGE_AUTHOR, a);
    }
    return a;
  } catch {
    return newId().slice(0, 8);
  }
}

function loadDoc(): Doc {
  try {
    const raw = localStorage.getItem(STORAGE_DOC);
    if (raw) return deserializeDoc(JSON.parse(raw) as DocJson);
  } catch {
    /* 壊れていたら新規 */
  }
  return createDoc(32, 32, defaultPalette());
}

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Record<string, string> = {},
  ...children: (Node | string)[]
): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  e.append(...children);
  return e;
}

export class App {
  private session: Session;
  private renderer: Renderer;
  private canvas: HTMLCanvasElement;
  private view: View = { zoom: 8, ox: 0, oy: 0 };
  private tool: Tool = 'pen';
  /** パレットのスロット（0始まり） */
  private colorSlot = 6;
  private layerId: Id;
  private frameId: Id;
  private pixelPerfect = true;
  private showGrid = true;
  private rampOpts: RampOptions = { ...defaultRampOptions };

  private pointers = new Map<number, PointerInfo>();
  private stroke?: { path: Point[]; preview: Map<number, number>; last: Point };
  private gesture?: { maxPointers: number; start: number; moved: boolean; dist: number; cx: number; cy: number };
  private saveTimer = 0;
  private sheet: HTMLElement;
  private sheetName = '';

  constructor(root: HTMLElement) {
    const doc = loadDoc();
    this.session = new Session(doc, loadAuthor());
    this.layerId = doc.layers[doc.layers.length - 1].id;
    this.frameId = doc.frames[0].id;

    root.innerHTML = '';
    this.canvas = el('canvas', { class: 'stage' });
    this.sheet = el('div', { class: 'sheet', hidden: '' });
    root.append(
      el('header', { class: 'toolbar', id: 'toolbar' }),
      el('main', { class: 'stage-wrap' }, this.canvas),
      this.sheet,
      el('footer', { class: 'bottombar', id: 'bottombar' }),
    );
    this.renderer = new Renderer(this.canvas);

    this.session.subscribe(() => {
      this.ensureValid();
      this.redraw();
      this.renderChrome();
      this.scheduleSave();
    });
    this.bindCanvas();
    this.bindKeys();
    // シートの開閉などで表示領域が変わったら描き直す（中央は保つ）
    let lastSize = { w: 0, h: 0 };
    new ResizeObserver(() => {
      const w = this.canvas.clientWidth;
      const h = this.canvas.clientHeight;
      if (lastSize.w) {
        this.view.ox += (w - lastSize.w) / 2;
        this.view.oy += (h - lastSize.h) / 2;
      }
      lastSize = { w, h };
      this.redraw();
    }).observe(this.canvas);
    this.renderChrome();
    requestAnimationFrame(() => {
      this.fit();
      this.redraw();
    });
  }

  private get doc(): Doc {
    return this.session.doc;
  }

  // ---------- 描画 ----------

  private redraw(): void {
    const preview: Preview | undefined = this.stroke ? { layerId: this.layerId, pixels: this.stroke.preview } : undefined;
    this.renderer.composite(this.doc, this.frameId, preview);
    this.renderer.draw(this.doc, this.view, this.showGrid);
  }

  private fit(): void {
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    const zoom = Math.max(1, Math.floor(Math.min(w / this.doc.width, h / this.doc.height) * 0.9));
    this.view = { zoom, ox: (w - this.doc.width * zoom) / 2, oy: (h - this.doc.height * zoom) / 2 };
  }

  private toDocPoint(clientX: number, clientY: number): Point {
    const r = this.canvas.getBoundingClientRect();
    return [Math.floor((clientX - r.left - this.view.ox) / this.view.zoom), Math.floor((clientY - r.top - this.view.oy) / this.view.zoom)];
  }

  private zoomAt(sx: number, sy: number, zoom: number): void {
    const z = Math.min(64, Math.max(1, zoom));
    const k = z / this.view.zoom;
    this.view = { zoom: z, ox: sx - (sx - this.view.ox) * k, oy: sy - (sy - this.view.oy) * k };
  }

  // ---------- 入力 ----------

  private bindCanvas(): void {
    const c = this.canvas;
    c.addEventListener('pointerdown', (e) => {
      c.setPointerCapture(e.pointerId);
      this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY });
      const n = this.pointers.size;
      const panButton = e.pointerType === 'mouse' && (e.button === 1 || e.button === 2);
      if (n >= 2 || panButton) {
        // 2本目の指が来たら描きかけを捨ててジェスチャーへ
        this.stroke = undefined;
        if (!this.gesture) this.gesture = { maxPointers: n, start: performance.now(), moved: false, dist: 0, cx: 0, cy: 0 };
        this.gesture.maxPointers = Math.max(this.gesture.maxPointers, panButton ? 1 : n);
        this.resetGestureAnchor();
        this.redraw();
        return;
      }
      if (this.gesture) return;
      this.beginTool(this.toDocPoint(e.clientX, e.clientY));
    });

    c.addEventListener('pointermove', (e) => {
      const p = this.pointers.get(e.pointerId);
      if (!p) return;
      p.x = e.clientX;
      p.y = e.clientY;
      if (this.gesture) {
        this.updateGesture();
        return;
      }
      if (this.stroke) {
        // 1フレームに複数の入力が来る端末（Apple Pencilなど）向けに取りこぼしを拾う
        const events = e.getCoalescedEvents?.() ?? [e];
        for (const ev of events) this.extendStroke(this.toDocPoint(ev.clientX, ev.clientY));
        this.redraw();
      }
    });

    const end = (e: PointerEvent) => {
      if (!this.pointers.delete(e.pointerId)) return;
      if (this.gesture) {
        if (this.pointers.size === 0) {
          const g = this.gesture;
          this.gesture = undefined;
          const quick = performance.now() - g.start < 300 && !g.moved;
          if (quick && g.maxPointers === 2) this.session.undo();
          else if (quick && g.maxPointers === 3) this.session.redo();
        } else {
          this.resetGestureAnchor();
        }
        return;
      }
      if (this.stroke) this.commitStroke();
    };
    c.addEventListener('pointerup', end);
    c.addEventListener('pointercancel', (e) => {
      this.stroke = undefined;
      end(e);
      this.redraw();
    });
    c.addEventListener('contextmenu', (e) => e.preventDefault());
    c.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        const r = c.getBoundingClientRect();
        if (e.ctrlKey || e.metaKey || Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
          this.zoomAt(e.clientX - r.left, e.clientY - r.top, this.view.zoom * Math.exp(-e.deltaY * 0.002));
        } else {
          this.view.ox -= e.deltaX;
          this.view.oy -= e.deltaY;
        }
        this.redraw();
      },
      { passive: false },
    );
  }

  private gestureCenter(): { cx: number; cy: number; dist: number } {
    const ps = [...this.pointers.values()];
    const cx = ps.reduce((s, p) => s + p.x, 0) / ps.length;
    const cy = ps.reduce((s, p) => s + p.y, 0) / ps.length;
    const dist = ps.length >= 2 ? Math.hypot(ps[0].x - ps[1].x, ps[0].y - ps[1].y) : 0;
    return { cx, cy, dist };
  }

  private resetGestureAnchor(): void {
    if (!this.gesture) return;
    Object.assign(this.gesture, this.gestureCenter());
  }

  private updateGesture(): void {
    const g = this.gesture!;
    const { cx, cy, dist } = this.gestureCenter();
    const r = this.canvas.getBoundingClientRect();
    if (Math.hypot(cx - g.cx, cy - g.cy) > 6 || Math.abs(dist - g.dist) > 6) g.moved = true;
    if (!g.moved) return;
    this.view.ox += cx - g.cx;
    this.view.oy += cy - g.cy;
    if (g.dist > 0 && dist > 0) this.zoomAt(cx - r.left, cy - r.top, this.view.zoom * (dist / g.dist));
    g.cx = cx;
    g.cy = cy;
    g.dist = dist;
    this.redraw();
  }

  private bindKeys(): void {
    window.addEventListener('keydown', (e) => {
      if ((e.target as HTMLElement).closest('input, textarea')) return;
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) this.session.redo();
        else this.session.undo();
        return;
      }
      if (mod && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        this.session.redo();
        return;
      }
      if (mod) return;
      const map: Record<string, Tool> = { b: 'pen', e: 'eraser', g: 'fill', i: 'picker' };
      const t = map[e.key.toLowerCase()];
      if (t) {
        this.tool = t;
        this.renderChrome();
      }
    });
  }

  // ---------- ツール ----------

  private activeCel(): Uint8Array {
    return getCel(this.doc, this.layerId, this.frameId);
  }

  private inBounds([x, y]: Point): boolean {
    return x >= 0 && y >= 0 && x < this.doc.width && y < this.doc.height;
  }

  private beginTool(p: Point): void {
    if (this.tool === 'picker') {
      this.pick(p);
      return;
    }
    if (this.tool === 'fill') {
      this.fill(p);
      return;
    }
    this.stroke = { path: [], preview: new Map(), last: p };
    this.extendStroke(p, true);
    this.redraw();
  }

  private extendStroke(p: Point, first = false): void {
    const s = this.stroke!;
    const pts = first ? [p] : line(s.last[0], s.last[1], p[0], p[1]).slice(1);
    s.last = p;
    const value = this.tool === 'eraser' ? TRANSPARENT : this.colorSlot + 1;
    for (const q of pts) {
      if (this.pixelPerfect && this.tool === 'pen') pushPixelPerfect(s.path, q);
      else s.path.push(q);
    }
    // 角を抜いた結果に合わせてプレビューを作り直す（末尾数点だけで十分だが単純さを優先）
    s.preview.clear();
    for (const q of s.path) if (this.inBounds(q)) s.preview.set(q[1] * this.doc.width + q[0], value);
  }

  private commitStroke(): void {
    const s = this.stroke!;
    this.stroke = undefined;
    const cel = this.activeCel();
    const changes: PixelChange[] = [];
    for (const [i, after] of s.preview) {
      const before = cel[i];
      if (before !== after) changes.push([i % this.doc.width, Math.floor(i / this.doc.width), before, after]);
    }
    if (changes.length) this.session.commit({ kind: 'setPixels', layerId: this.layerId, frameId: this.frameId, changes });
    else this.redraw();
  }

  private fill([x, y]: Point): void {
    if (!this.inBounds([x, y])) return;
    const { width: w, height: h } = this.doc;
    const cel = this.activeCel();
    const target = cel[y * w + x];
    const value = this.colorSlot + 1;
    if (target === value) return;
    const seen = new Uint8Array(w * h);
    const stack = [y * w + x];
    const changes: PixelChange[] = [];
    while (stack.length) {
      const i = stack.pop()!;
      if (seen[i] || cel[i] !== target) continue;
      seen[i] = 1;
      const px = i % w;
      const py = (i - px) / w;
      changes.push([px, py, target, value]);
      if (px > 0) stack.push(i - 1);
      if (px < w - 1) stack.push(i + 1);
      if (py > 0) stack.push(i - w);
      if (py < h - 1) stack.push(i + w);
    }
    this.session.commit({ kind: 'setPixels', layerId: this.layerId, frameId: this.frameId, changes });
  }

  private pick([x, y]: Point): void {
    if (!this.inBounds([x, y])) return;
    const i = y * this.doc.width + x;
    for (let li = this.doc.layers.length - 1; li >= 0; li--) {
      const layer = this.doc.layers[li];
      if (!layer.visible) continue;
      const v = this.doc.cels.get(celKey(layer.id, this.frameId))?.[i] ?? TRANSPARENT;
      if (v !== TRANSPARENT) {
        this.colorSlot = v - 1;
        this.tool = 'pen';
        this.renderChrome();
        return;
      }
    }
  }

  // ---------- 保存・書き出し ----------

  private scheduleSave(): void {
    clearTimeout(this.saveTimer);
    this.saveTimer = window.setTimeout(() => {
      try {
        localStorage.setItem(STORAGE_DOC, JSON.stringify(serializeDoc(this.doc)));
      } catch {
        /* 容量オーバーなどは無視（試作） */
      }
    }, 400);
  }

  private async exportPng(scale: number): Promise<void> {
    this.renderer.composite(this.doc, this.frameId);
    const src = this.renderer.canvas;
    const out = document.createElement('canvas');
    out.width = src.width * scale;
    out.height = src.height * scale;
    const ctx = out.getContext('2d')!;
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(src, 0, 0, out.width, out.height);
    const blob = await new Promise<Blob | null>((r) => out.toBlob(r, 'image/png'));
    if (!blob) return;
    const file = new File([blob], `dotcom-x${scale}.png`, { type: 'image/png' });
    // iPhoneでは共有シートから「画像を保存」できる
    if (navigator.canShare?.({ files: [file] })) {
      try {
        await navigator.share({ files: [file] });
        return;
      } catch {
        /* キャンセル時はダウンロードにフォールバックしない */
        return;
      }
    }
    const a = el('a', { href: URL.createObjectURL(blob), download: file.name });
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  private newDocument(): void {
    const size = prompt('キャンバスサイズ（例: 32 または 64x48）', `${this.doc.width}x${this.doc.height}`);
    if (!size) return;
    const m = /^(\d+)(?:\s*[x×]\s*(\d+))?$/.exec(size.trim());
    if (!m) return;
    const w = Math.min(512, Math.max(1, +m[1]));
    const h = Math.min(512, Math.max(1, +(m[2] ?? m[1])));
    const doc = createDoc(w, h, this.doc.palette);
    try {
      localStorage.setItem(STORAGE_DOC, JSON.stringify(serializeDoc(doc)));
    } catch {
      /* noop */
    }
    location.reload();
  }

  // ---------- UI ----------

  private renderChrome(): void {
    this.renderToolbar();
    this.renderBottom();
    if (this.sheetName) this.renderSheet();
  }

  private button(label: string, onClick: () => void, opts: { active?: boolean; disabled?: boolean; title?: string } = {}): HTMLButtonElement {
    const b = el('button', { type: 'button', title: opts.title ?? label }, label);
    if (opts.active) b.classList.add('active');
    if (opts.disabled) b.disabled = true;
    b.addEventListener('click', onClick);
    return b;
  }

  private renderToolbar(): void {
    const bar = document.getElementById('toolbar')!;
    bar.replaceChildren(
      this.button('↶', () => this.session.undo(), { disabled: !this.session.canUndo, title: '取り消し（2本指タップ）' }),
      this.button('↷', () => this.session.redo(), { disabled: !this.session.canRedo, title: 'やり直し（3本指タップ）' }),
      el('span', { class: 'sep' }),
      ...(Object.keys(TOOL_LABELS) as Tool[]).map((t) =>
        this.button(TOOL_LABELS[t], () => {
          this.tool = t;
          this.renderChrome();
        }, { active: this.tool === t }),
      ),
      el('span', { class: 'sep' }),
      this.button('PP', () => {
        this.pixelPerfect = !this.pixelPerfect;
        this.renderChrome();
      }, { active: this.pixelPerfect, title: 'ピクセルパーフェクト（角の二重ドットを自動で抜く）' }),
      this.button('#', () => {
        this.showGrid = !this.showGrid;
        this.renderChrome();
        this.redraw();
      }, { active: this.showGrid, title: 'グリッド' }),
      this.button('⤢', () => {
        this.fit();
        this.redraw();
      }, { title: '全体表示' }),
      this.button('…', () => this.toggleSheet('menu'), { active: this.sheetName === 'menu', title: 'メニュー' }),
    );
  }

  private renderBottom(): void {
    const bar = document.getElementById('bottombar')!;
    const strip = el('div', { class: 'palette' });
    this.doc.palette.forEach((rgb, i) => {
      const sw = el('button', { type: 'button', class: 'swatch', title: hex(rgb) });
      sw.style.background = hex(rgb);
      if (i === this.colorSlot) sw.classList.add('selected');
      sw.addEventListener('click', () => {
        this.colorSlot = i;
        if (this.tool === 'eraser' || this.tool === 'picker') this.tool = 'pen';
        this.renderChrome();
      });
      strip.append(sw);
    });
    bar.replaceChildren(
      strip,
      el(
        'div',
        { class: 'tabs' },
        this.button('色', () => this.toggleSheet('color'), { active: this.sheetName === 'color' }),
        this.button('ランプ', () => this.toggleSheet('ramp'), { active: this.sheetName === 'ramp' }),
        this.button('診断', () => this.toggleSheet('diagnose'), { active: this.sheetName === 'diagnose' }),
        this.button('レイヤー', () => this.toggleSheet('layers'), { active: this.sheetName === 'layers' }),
      ),
    );
  }

  private toggleSheet(name: string): void {
    this.sheetName = this.sheetName === name ? '' : name;
    this.sheet.hidden = !this.sheetName;
    this.renderChrome();
  }

  private renderSheet(): void {
    const s = this.sheet;
    switch (this.sheetName) {
      case 'color':
        return s.replaceChildren(...this.colorSheet());
      case 'ramp':
        return s.replaceChildren(...this.rampSheet());
      case 'diagnose':
        return s.replaceChildren(...this.diagnoseSheet());
      case 'layers':
        return s.replaceChildren(...this.layerSheet());
      case 'menu':
        return s.replaceChildren(...this.menuSheet());
    }
  }

  private colorSheet(): Node[] {
    const slot = this.colorSlot;
    const current = this.doc.palette[slot];
    const input = el('input', { type: 'color', value: hex(current) });
    const text = el('input', { type: 'text', value: hex(current), inputmode: 'text', size: '8' });
    const apply = (v: string) => {
      let rgb: number;
      try {
        rgb = parseHex(v);
      } catch {
        return;
      }
      const before = this.doc.palette[slot];
      if (rgb !== before) this.session.commit({ kind: 'setPaletteColor', slot, before, after: rgb });
    };
    input.addEventListener('change', () => apply(input.value));
    text.addEventListener('change', () => apply(text.value));
    return [
      el('h2', {}, `スロット ${slot + 1} の色`),
      el('p', { class: 'hint' }, 'パレットの色を変えると、その色で描いたところが全部変わる（非破壊）。'),
      el('div', { class: 'row' }, input, text),
    ];
  }

  private rampSheet(): Node[] {
    const base = this.doc.palette[this.colorSlot];
    const ramp = generateRamp(base, this.rampOpts);
    const preview = el('div', { class: 'ramp' });
    for (const c of ramp) {
      const sw = el('span', { class: 'swatch big', title: hex(c) });
      sw.style.background = hex(c);
      if (c === base) sw.classList.add('base');
      preview.append(sw);
    }
    const slider = (label: string, key: keyof RampOptions, min: number, max: number, step: number) => {
      const input = el('input', { type: 'range', min: `${min}`, max: `${max}`, step: `${step}`, value: `${this.rampOpts[key]}` });
      const out = el('output', {}, `${this.rampOpts[key]}`);
      input.addEventListener('input', () => {
        this.rampOpts = { ...this.rampOpts, [key]: Number(input.value) };
        this.renderSheet();
      });
      return el('label', { class: 'slider' }, el('span', {}, label), input, out);
    };
    return [
      el('h2', {}, 'ランプ生成'),
      el('p', { class: 'hint' }, '選択中の色をベースに、影は青紫、ハイライトは黄の方向へ色相をずらした段階色を作る。'),
      preview,
      slider('段数', 'steps', 2, 9, 1),
      slider('明度の幅', 'lightnessSpan', 0.05, 0.5, 0.01),
      slider('色相ずらし', 'hueShift', 0, 60, 1),
      slider('彩度の落とし', 'chromaFalloff', 0, 1, 0.05),
      el(
        'div',
        { class: 'row' },
        this.button('パレットに追加', () => {
          const colors = ramp.filter((c) => c !== base);
          if (colors.length) this.session.commit({ kind: 'appendPaletteColors', colors });
        }),
        this.button('初期値に戻す', () => {
          this.rampOpts = { ...defaultRampOptions };
          this.renderSheet();
        }),
      ),
    ];
  }

  private diagnoseSheet(): Node[] {
    const issues = diagnose(this.doc);
    const sw = (slot: number) => {
      const b = el('button', { type: 'button', class: 'swatch', title: `スロット ${slot + 1}` });
      b.style.background = hex(this.doc.palette[slot]);
      b.addEventListener('click', () => {
        this.colorSlot = slot;
        this.renderChrome();
      });
      return b;
    };
    const dups = issues.filter((i) => i.kind === 'nearDuplicate');
    const unused = issues.filter((i) => i.kind === 'unused');
    return [
      el('h2', {}, 'パレット診断'),
      el('h3', {}, `似すぎている色（${dups.length}組）`),
      ...(dups.length
        ? dups.map((d) =>
            d.kind === 'nearDuplicate'
              ? el('div', { class: 'row' }, sw(d.slots[0]), sw(d.slots[1]), el('span', { class: 'hint' }, `差 ${d.distance.toFixed(3)}`))
              : el('span'),
          )
        : [el('p', { class: 'hint' }, 'なし')]),
      el('h3', {}, `まだ使っていない色（${unused.length}色）`),
      el('div', { class: 'row wrap' }, ...unused.map((u) => (u.kind === 'unused' ? sw(u.slot) : el('span')))),
    ];
  }

  private layerSheet(): Node[] {
    const list = el('ul', { class: 'layers' });
    [...this.doc.layers].reverse().forEach((layer) => {
      const li = el('li', {});
      if (layer.id === this.layerId) li.classList.add('active');
      const vis = this.button(layer.visible ? '👁' : '—', () =>
        this.session.commit({ kind: 'updateLayer', layerId: layer.id, before: { visible: layer.visible }, after: { visible: !layer.visible } }),
      );
      const name = el('button', { type: 'button', class: 'name' }, layer.name);
      name.addEventListener('click', () => {
        this.layerId = layer.id;
        this.renderChrome();
      });
      name.addEventListener('dblclick', () => {
        const n = prompt('レイヤー名', layer.name);
        if (n && n !== layer.name)
          this.session.commit({ kind: 'updateLayer', layerId: layer.id, before: { name: layer.name }, after: { name: n } });
      });
      li.append(vis, name);
      list.append(li);
    });
    return [
      el('h2', {}, 'レイヤー'),
      list,
      el(
        'div',
        { class: 'row' },
        this.button('追加', () => {
          const index = this.doc.layers.findIndex((l) => l.id === this.layerId) + 1;
          const layer = { id: newId(), name: `レイヤー ${this.doc.layers.length + 1}`, visible: true };
          this.layerId = layer.id;
          this.session.commit({ kind: 'addLayer', layer, index });
        }),
        this.button('削除', () => {
          if (this.doc.layers.length <= 1) return;
          const index = this.doc.layers.findIndex((l) => l.id === this.layerId);
          const layer = this.doc.layers[index];
          this.layerId = this.doc.layers[index > 0 ? index - 1 : 1].id;
          this.session.commit({ kind: 'removeLayer', layer: { ...layer }, index, cels: {} });
        }, { disabled: this.doc.layers.length <= 1 }),
      ),
      el('p', { class: 'hint' }, '名前をダブルタップで変更。'),
    ];
  }

  private menuSheet(): Node[] {
    return [
      el('h2', {}, 'メニュー'),
      el(
        'div',
        { class: 'row wrap' },
        this.button('新規', () => this.newDocument()),
        this.button('PNG ×1', () => void this.exportPng(1)),
        this.button('PNG ×8', () => void this.exportPng(8)),
      ),
      el('p', { class: 'hint' }, `${this.doc.width}×${this.doc.height} ／ 操作 ${this.session.log.length} 件 ／ 自動保存（このブラウザ内）`),
      el('p', { class: 'hint' }, '2本指タップで取り消し、3本指タップでやり直し。2本指でつまんで拡大・移動。'),
    ];
  }

  /** 取り消しなどで消えたレイヤーや色を選んだままにしない */
  private ensureValid(): void {
    if (!this.doc.layers.some((l) => l.id === this.layerId)) this.layerId = this.doc.layers[this.doc.layers.length - 1].id;
    if (this.colorSlot >= this.doc.palette.length) this.colorSlot = Math.max(0, this.doc.palette.length - 1);
  }
}
