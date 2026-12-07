/**
 * エディタの状態と編集ロジック。DOMの組み立ては views 側。
 */
import { suggestAa, type AaSuggestion } from '../color/aa';
import { shadeTable } from '../color/shading';
import { captureContent, captureFrameCels, createDoc, deserializeDoc, encodeCel, getCel, newId, serializeDoc, type DocJson } from '../core/document';
import { ellipsePoints, floodFill, mirror, rectPoints, stamp, type Symmetry } from '../core/raster';
import { Session } from '../core/session';
import { line, pushPixelPerfect, type Point } from '../core/stroke';
import { mergePaletteSlots, movePaletteSlot, removePaletteSlot, resizeCanvas } from '../core/transform';
import { celKey, TRANSPARENT, type ContentSnapshot, type Doc, type Id, type OpBody, type PixelChange, type Rgb } from '../core/types';
import type { IndexedImage } from '../io/image';
import { defaultPalette } from './defaults';

export type Tool = 'pencil' | 'eraser' | 'fill' | 'picker' | 'line' | 'rect' | 'ellipse' | 'select' | 'shade';

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Clip {
  w: number;
  h: number;
  pixels: Uint8Array;
}

type ChangeKind = 'doc' | 'ui' | 'view';

const STORAGE_DOC = 'dotcom.doc';
const STORAGE_PREFS = 'dotcom.prefs';
const STORAGE_AUTHOR = 'dotcom.author';

function storageGet(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function storageSet(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* 容量オーバーなど */
  }
}

interface Prefs {
  brushSize: number;
  pixelPerfect: boolean;
  showGrid: boolean;
  onion: boolean;
  precise: boolean;
  shapeFilled: boolean;
  timelineOpen: boolean;
}

export class Editor {
  session!: Session;
  layerId!: Id;
  frameId!: Id;
  tool: Tool = 'pencil';
  /** パレットのスロット（0始まり）。-1 は透明 */
  primary = 6;
  secondary = 4;
  brushSize = 1;
  pixelPerfect = true;
  shapeFilled = false;
  fillContiguous = true;
  shadeDir: 'lighter' | 'darker' = 'darker';
  symmetry: Symmetry = { x: false, y: false };
  showGrid = true;
  onion = false;
  /** 指で描くとき、カーソルを指の上にずらす */
  precise = false;
  timelineOpen = true;
  selection: Rect | null = null;
  clipboard: Clip | null = null;
  playing = false;
  aa: AaSuggestion[] = [];
  /** 描画中のプレビュー（アクティブなレイヤーとフレームに重ねる） */
  preview: Map<number, number> | null = null;
  /** 移動中の選択範囲のずれ */
  selectionOffset: Point | null = null;
  hover: Point | null = null;

  private listeners = new Set<(kind: ChangeKind) => void>();
  private saveTimer = 0;
  private playTimer = 0;
  private author: string;

  // ストローク中の状態
  private stroke?: {
    tool: Tool;
    value: number;
    start: Point;
    last: Point;
    path: Point[];
    shaded?: Set<number>;
    moveFrom?: Rect;
  };

  constructor() {
    let author = storageGet(STORAGE_AUTHOR);
    if (!author) {
      author = newId().slice(0, 8);
      storageSet(STORAGE_AUTHOR, author);
    }
    this.author = author;
    let doc: Doc | undefined;
    const raw = storageGet(STORAGE_DOC);
    if (raw) {
      try {
        doc = deserializeDoc(JSON.parse(raw) as DocJson);
      } catch {
        doc = undefined;
      }
    }
    this.loadPrefs();
    this.setDoc(doc ?? createDoc(32, 32, defaultPalette()));
  }

  get doc(): Doc {
    return this.session.doc;
  }

  subscribe(fn: (kind: ChangeKind) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  emit(kind: ChangeKind): void {
    for (const fn of this.listeners) fn(kind);
    if (kind === 'ui') this.savePrefs();
  }

  setDoc(doc: Doc): void {
    this.session = new Session(doc, this.author);
    this.layerId = doc.layers[doc.layers.length - 1].id;
    this.frameId = doc.frames[0].id;
    this.selection = null;
    this.aa = [];
    this.primary = Math.min(this.primary, doc.palette.length - 1);
    this.secondary = Math.min(this.secondary, doc.palette.length - 1);
    this.session.subscribe(() => {
      this.ensureValid();
      this.aa = [];
      this.scheduleSave();
      this.emit('doc');
    });
    this.scheduleSave();
    this.emit('doc');
  }

  commit(body: OpBody): void {
    this.session.commit(body);
  }

  undo(): void {
    this.session.undo();
  }

  redo(): void {
    this.session.redo();
  }

  private ensureValid(): void {
    const d = this.doc;
    if (!d.layers.some((l) => l.id === this.layerId)) this.layerId = d.layers[d.layers.length - 1].id;
    if (!d.frames.some((f) => f.id === this.frameId)) this.frameId = d.frames[0].id;
    this.primary = Math.min(this.primary, d.palette.length - 1);
    this.secondary = Math.min(this.secondary, d.palette.length - 1);
    if (this.selection) this.selection = clipRect(this.selection, d.width, d.height);
  }

  // ---------- 保存 ----------

  private scheduleSave(): void {
    clearTimeout(this.saveTimer);
    this.saveTimer = window.setTimeout(() => storageSet(STORAGE_DOC, JSON.stringify(serializeDoc(this.doc))), 500);
  }

  private loadPrefs(): void {
    const raw = storageGet(STORAGE_PREFS);
    if (!raw) {
      this.precise = matchMedia('(pointer: coarse)').matches;
      return;
    }
    try {
      const p = JSON.parse(raw) as Partial<Prefs>;
      Object.assign(this, p);
    } catch {
      /* noop */
    }
  }

  private savePrefs(): void {
    const p: Prefs = {
      brushSize: this.brushSize,
      pixelPerfect: this.pixelPerfect,
      showGrid: this.showGrid,
      onion: this.onion,
      precise: this.precise,
      shapeFilled: this.shapeFilled,
      timelineOpen: this.timelineOpen,
    };
    storageSet(STORAGE_PREFS, JSON.stringify(p));
  }

  // ---------- 色 ----------

  get primaryRgb(): Rgb | undefined {
    return this.doc.palette[this.primary];
  }

  setColor(slot: number, which: 'primary' | 'secondary' = 'primary'): void {
    if (which === 'primary') this.primary = slot;
    else this.secondary = slot;
    if (this.tool === 'eraser' || this.tool === 'picker') this.tool = 'pencil';
    this.emit('ui');
  }

  swapColors(): void {
    [this.primary, this.secondary] = [this.secondary, this.primary];
    this.emit('ui');
  }

  setPaletteColor(slot: number, rgb: Rgb, before = this.doc.palette[slot]): void {
    if (rgb === before) return;
    this.commit({ kind: 'setPaletteColor', slot, before, after: rgb });
  }

  addColors(colors: Rgb[]): void {
    if (!colors.length) return;
    const room = 255 - this.doc.palette.length;
    if (room <= 0) return;
    this.commit({ kind: 'appendPaletteColors', colors: colors.slice(0, room) });
  }

  private replace(after: ContentSnapshot): void {
    this.commit({ kind: 'replaceContent', before: captureContent(this.doc), after });
  }

  removeColor(slot: number): void {
    if (this.doc.palette.length <= 1) return;
    this.replace(removePaletteSlot(this.doc, slot));
  }

  moveColor(from: number, to: number): void {
    if (to < 0 || to >= this.doc.palette.length || from === to) return;
    this.replace(movePaletteSlot(this.doc, from, to));
    if (this.primary === from) this.primary = to;
  }

  mergeColors(keep: number, drop: number): void {
    this.replace(mergePaletteSlots(this.doc, keep, drop));
  }

  // ---------- レイヤー ----------

  addLayer(): void {
    const index = this.doc.layers.findIndex((l) => l.id === this.layerId) + 1;
    const layer = { id: newId(), name: `レイヤー ${this.doc.layers.length + 1}`, visible: true };
    this.layerId = layer.id;
    this.commit({ kind: 'addLayer', layer, index });
  }

  duplicateLayer(): void {
    const index = this.doc.layers.findIndex((l) => l.id === this.layerId);
    const src = this.doc.layers[index];
    const cels: Record<Id, string> = {};
    for (const f of this.doc.frames) {
      const cel = this.doc.cels.get(celKey(src.id, f.id));
      if (cel) cels[f.id] = encodeCel(cel);
    }
    const layer = { id: newId(), name: `${src.name} のコピー`, visible: true };
    this.layerId = layer.id;
    this.commit({ kind: 'addLayer', layer, index: index + 1, cels });
  }

  removeLayer(): void {
    if (this.doc.layers.length <= 1) return;
    const index = this.doc.layers.findIndex((l) => l.id === this.layerId);
    const layer = this.doc.layers[index];
    this.layerId = this.doc.layers[index > 0 ? index - 1 : 1].id;
    this.commit({ kind: 'removeLayer', layer: { ...layer }, index, cels: {} });
  }

  moveLayer(delta: number): void {
    const from = this.doc.layers.findIndex((l) => l.id === this.layerId);
    const to = from + delta;
    if (to < 0 || to >= this.doc.layers.length) return;
    this.commit({ kind: 'moveLayer', layerId: this.layerId, from, to });
  }

  toggleLayer(id: Id): void {
    const l = this.doc.layers.find((x) => x.id === id);
    if (l) this.commit({ kind: 'updateLayer', layerId: id, before: { visible: l.visible }, after: { visible: !l.visible } });
  }

  renameLayer(id: Id, name: string): void {
    const l = this.doc.layers.find((x) => x.id === id);
    if (l && name && name !== l.name) this.commit({ kind: 'updateLayer', layerId: id, before: { name: l.name }, after: { name } });
  }

  selectCel(layerId: Id, frameId: Id): void {
    this.layerId = layerId;
    this.frameId = frameId;
    this.aa = [];
    this.emit('ui');
  }

  // ---------- フレーム ----------

  get frameIndex(): number {
    return this.doc.frames.findIndex((f) => f.id === this.frameId);
  }

  addFrame(duplicate = true): void {
    const index = this.frameIndex + 1;
    const cur = this.doc.frames[this.frameIndex];
    const frame = { id: newId(), duration: cur.duration };
    const cels = duplicate ? captureFrameCels(this.doc, this.frameId) : undefined;
    this.frameId = frame.id;
    this.commit({ kind: 'addFrame', frame, index, cels });
  }

  removeFrame(): void {
    if (this.doc.frames.length <= 1) return;
    const index = this.frameIndex;
    const frame = this.doc.frames[index];
    this.frameId = this.doc.frames[index > 0 ? index - 1 : 1].id;
    this.commit({ kind: 'removeFrame', frame: { ...frame }, index, cels: {} });
  }

  moveFrame(delta: number): void {
    const from = this.frameIndex;
    const to = from + delta;
    if (to < 0 || to >= this.doc.frames.length) return;
    this.commit({ kind: 'moveFrame', frameId: this.frameId, from, to });
  }

  setFrameDuration(ms: number, all = false): void {
    const d = Math.max(10, Math.min(10000, Math.round(ms)));
    const targets = all ? this.doc.frames : this.doc.frames.filter((f) => f.id === this.frameId);
    for (const f of targets) {
      if (f.duration !== d) this.commit({ kind: 'updateFrame', frameId: f.id, before: { duration: f.duration }, after: { duration: d } });
    }
  }

  gotoFrame(delta: number): void {
    const n = this.doc.frames.length;
    this.frameId = this.doc.frames[(this.frameIndex + delta + n) % n].id;
    this.aa = [];
    this.emit('ui');
  }

  togglePlay(): void {
    this.playing = !this.playing;
    clearTimeout(this.playTimer);
    if (this.playing) this.tick();
    this.emit('ui');
  }

  private tick(): void {
    const f = this.doc.frames[this.frameIndex];
    this.playTimer = window.setTimeout(() => {
      if (!this.playing) return;
      this.gotoFrame(1);
      this.tick();
    }, f.duration);
  }

  // ---------- キャンバス全体 ----------

  resize(width: number, height: number, ax: number, ay: number): void {
    if (width === this.doc.width && height === this.doc.height) return;
    this.replace(resizeCanvas(this.doc, width, height, ax, ay));
  }

  newDocument(width: number, height: number, keepPalette: boolean): void {
    this.setDoc(createDoc(width, height, keepPalette ? this.doc.palette : defaultPalette()));
  }

  importImage(img: IndexedImage): void {
    const doc = createDoc(img.width, img.height, img.palette.length ? img.palette : defaultPalette());
    getCel(doc, doc.layers[0].id, doc.frames[0].id).set(img.pixels);
    this.setDoc(doc);
  }

  // ---------- 描画ツール ----------

  private activeCel(): Uint8Array {
    return getCel(this.doc, this.layerId, this.frameId);
  }

  private inBounds([x, y]: Point): boolean {
    return x >= 0 && y >= 0 && x < this.doc.width && y < this.doc.height;
  }

  private insideSelection([x, y]: Point): boolean {
    const s = this.selection;
    return !s || (x >= s.x && y >= s.y && x < s.x + s.w && y < s.y + s.h);
  }

  get activeLayerVisible(): boolean {
    return this.doc.layers.find((l) => l.id === this.layerId)?.visible ?? false;
  }

  pointerDown(p: Point, alt: 'primary' | 'secondary' = 'primary'): void {
    if (this.playing) this.togglePlay();
    const slot = alt === 'primary' ? this.primary : this.secondary;
    const value = slot < 0 ? TRANSPARENT : slot + 1;
    switch (this.tool) {
      case 'picker':
        this.pick(p, alt);
        return;
      case 'fill':
        this.fill(p, value);
        return;
      case 'select': {
        const s = this.selection;
        if (s && p[0] >= s.x && p[1] >= s.y && p[0] < s.x + s.w && p[1] < s.y + s.h) {
          this.stroke = { tool: 'select', value, start: p, last: p, path: [], moveFrom: { ...s } };
          this.selectionOffset = [0, 0];
        } else {
          this.stroke = { tool: 'select', value, start: p, last: p, path: [] };
          this.selection = null;
        }
        this.emit('view');
        return;
      }
    }
    const v = this.tool === 'eraser' ? TRANSPARENT : value;
    this.stroke = { tool: this.tool, value: v, start: p, last: p, path: [], shaded: new Set() };
    this.preview = new Map();
    this.extend(p, true);
    this.emit('view');
  }

  pointerMove(p: Point): void {
    const s = this.stroke;
    if (!s) return;
    if (s.tool === 'select') {
      if (s.moveFrom) {
        this.selectionOffset = [p[0] - s.start[0], p[1] - s.start[1]];
        this.buildMovePreview();
      } else {
        this.selection = clipRect(normRect(s.start, p), this.doc.width, this.doc.height);
      }
      s.last = p;
      this.emit('view');
      return;
    }
    if (p[0] === s.last[0] && p[1] === s.last[1]) return;
    this.extend(p);
    this.emit('view');
  }

  pointerUp(): void {
    const s = this.stroke;
    if (!s) return;
    this.stroke = undefined;
    if (s.tool === 'select') {
      if (s.moveFrom && this.selectionOffset && this.preview) {
        const [dx, dy] = this.selectionOffset;
        this.commitPreview();
        this.selection = clipRect({ ...s.moveFrom, x: s.moveFrom.x + dx, y: s.moveFrom.y + dy }, this.doc.width, this.doc.height);
      } else if (this.selection && (this.selection.w <= 1 && this.selection.h <= 1) && s.start[0] === s.last[0] && s.start[1] === s.last[1]) {
        this.selection = null;
      }
      this.preview = null;
      this.selectionOffset = null;
      this.emit('ui');
      return;
    }
    this.commitPreview();
  }

  cancelStroke(): void {
    this.stroke = undefined;
    this.preview = null;
    this.selectionOffset = null;
    this.emit('view');
  }

  get stroking(): boolean {
    return !!this.stroke;
  }

  private extend(p: Point, first = false): void {
    const s = this.stroke!;
    const w = this.doc.width;
    const h = this.doc.height;
    let pts: Point[];
    switch (s.tool) {
      case 'line':
        pts = line(s.start[0], s.start[1], p[0], p[1]);
        this.preview!.clear();
        break;
      case 'rect':
      case 'ellipse': {
        const fn = s.tool === 'rect' ? rectPoints : ellipsePoints;
        pts = fn(s.start[0], s.start[1], p[0], p[1], this.shapeFilled);
        this.preview!.clear();
        break;
      }
      default: {
        const seg = first ? [p] : line(s.last[0], s.last[1], p[0], p[1]).slice(1);
        if (s.tool === 'pencil' && this.pixelPerfect && this.brushSize === 1) {
          for (const q of seg) pushPixelPerfect(s.path, q);
          pts = s.path;
          this.preview!.clear();
        } else {
          pts = seg;
        }
      }
    }
    s.last = p;
    const size = s.tool === 'pencil' || s.tool === 'eraser' || s.tool === 'shade' || s.tool === 'line' ? this.brushSize : 1;
    const all = mirror(stamp(pts, size), w, h, this.symmetry);
    const cel = this.activeCel();
    const table = s.tool === 'shade' ? shadeTable(this.doc.palette) : null;
    for (const q of all) {
      if (!this.inBounds(q) || !this.insideSelection(q)) continue;
      const i = q[1] * w + q[0];
      if (table) {
        // 陰影ブラシ: 1回のストロークで同じピクセルは1段だけ動かす
        if (s.shaded!.has(i)) continue;
        s.shaded!.add(i);
        const cur = cel[i];
        if (cur === TRANSPARENT) continue;
        const next = (this.shadeDir === 'darker' ? table.darker : table.lighter)[cur];
        if (next !== cur) this.preview!.set(i, next);
        continue;
      }
      this.preview!.set(i, s.value);
    }
  }

  private buildMovePreview(): void {
    const s = this.stroke!;
    const from = s.moveFrom!;
    const [dx, dy] = this.selectionOffset!;
    const w = this.doc.width;
    const cel = this.activeCel();
    const pv = new Map<number, number>();
    for (let y = from.y; y < from.y + from.h; y++) for (let x = from.x; x < from.x + from.w; x++) pv.set(y * w + x, TRANSPARENT);
    for (let y = from.y; y < from.y + from.h; y++) {
      for (let x = from.x; x < from.x + from.w; x++) {
        const v = cel[y * w + x];
        const tx = x + dx;
        const ty = y + dy;
        if (v === TRANSPARENT || !this.inBounds([tx, ty])) continue;
        pv.set(ty * w + tx, v);
      }
    }
    this.preview = pv;
  }

  private commitPreview(): void {
    const pv = this.preview;
    this.preview = null;
    if (!pv) return;
    this.commitValues(pv);
  }

  /** index -> 値 の変更をまとめて1つの操作にする */
  commitValues(values: Map<number, number>): void {
    const cel = this.activeCel();
    const w = this.doc.width;
    const changes: PixelChange[] = [];
    for (const [i, after] of values) {
      const before = cel[i];
      if (before !== after) changes.push([i % w, Math.floor(i / w), before, after]);
    }
    if (changes.length) this.commit({ kind: 'setPixels', layerId: this.layerId, frameId: this.frameId, changes });
    else this.emit('view');
  }

  private fill([x, y]: Point, value: number): void {
    if (!this.inBounds([x, y]) || !this.insideSelection([x, y])) return;
    const w = this.doc.width;
    const idx = floodFill(this.activeCel(), w, this.doc.height, x, y, this.fillContiguous);
    const pv = new Map<number, number>();
    for (const i of idx) if (this.insideSelection([i % w, Math.floor(i / w)])) pv.set(i, value);
    this.commitValues(pv);
  }

  private pick([x, y]: Point, which: 'primary' | 'secondary'): void {
    if (!this.inBounds([x, y])) return;
    const i = y * this.doc.width + x;
    for (let li = this.doc.layers.length - 1; li >= 0; li--) {
      const layer = this.doc.layers[li];
      if (!layer.visible) continue;
      const v = this.doc.cels.get(celKey(layer.id, this.frameId))?.[i] ?? TRANSPARENT;
      if (v !== TRANSPARENT) {
        this.setColor(v - 1, which);
        return;
      }
    }
  }

  // ---------- 選択範囲 ----------

  selectAll(): void {
    this.selection = { x: 0, y: 0, w: this.doc.width, h: this.doc.height };
    this.emit('ui');
  }

  deselect(): void {
    this.selection = null;
    this.emit('ui');
  }

  private selectionOrAll(): Rect {
    return this.selection ?? { x: 0, y: 0, w: this.doc.width, h: this.doc.height };
  }

  private transformSelection(map: (x: number, y: number, r: Rect) => Point): void {
    const r = this.selectionOrAll();
    const w = this.doc.width;
    const cel = this.activeCel();
    const pv = new Map<number, number>();
    for (let y = r.y; y < r.y + r.h; y++) for (let x = r.x; x < r.x + r.w; x++) pv.set(y * w + x, TRANSPARENT);
    for (let y = r.y; y < r.y + r.h; y++) {
      for (let x = r.x; x < r.x + r.w; x++) {
        const v = cel[y * w + x];
        if (v === TRANSPARENT) continue;
        const [tx, ty] = map(x, y, r);
        if (this.inBounds([tx, ty])) pv.set(ty * w + tx, v);
      }
    }
    this.commitValues(pv);
  }

  flip(axis: 'h' | 'v'): void {
    this.transformSelection((x, y, r) => (axis === 'h' ? [r.x + r.w - 1 - (x - r.x), y] : [x, r.y + r.h - 1 - (y - r.y)]));
  }

  /** 選択範囲の中心で90度回す */
  rotate90(): void {
    const r = this.selectionOrAll();
    const cx = r.x + (r.w - 1) / 2;
    const cy = r.y + (r.h - 1) / 2;
    this.transformSelection((x, y) => [Math.round(cx - (y - cy)), Math.round(cy + (x - cx))]);
    if (this.selection) {
      const s = this.selection;
      this.selection = clipRect(
        { x: Math.round(cx - (s.h - 1) / 2), y: Math.round(cy - (s.w - 1) / 2), w: s.h, h: s.w },
        this.doc.width,
        this.doc.height,
      );
    }
  }

  clearSelection(): void {
    const r = this.selectionOrAll();
    const w = this.doc.width;
    const pv = new Map<number, number>();
    for (let y = r.y; y < r.y + r.h; y++) for (let x = r.x; x < r.x + r.w; x++) pv.set(y * w + x, TRANSPARENT);
    this.commitValues(pv);
  }

  copy(): void {
    const r = this.selectionOrAll();
    const cel = this.activeCel();
    const pixels = new Uint8Array(r.w * r.h);
    for (let y = 0; y < r.h; y++) for (let x = 0; x < r.w; x++) pixels[y * r.w + x] = cel[(r.y + y) * this.doc.width + r.x + x];
    this.clipboard = { w: r.w, h: r.h, pixels };
    this.emit('ui');
  }

  cut(): void {
    this.copy();
    this.clearSelection();
  }

  /** 選択範囲の左上（なければ左上）に貼り、その範囲を選択して動かせるようにする */
  paste(): void {
    const c = this.clipboard;
    if (!c) return;
    const at = this.selection ? { x: this.selection.x, y: this.selection.y } : { x: 0, y: 0 };
    const w = this.doc.width;
    const pv = new Map<number, number>();
    for (let y = 0; y < c.h; y++) {
      for (let x = 0; x < c.w; x++) {
        const v = c.pixels[y * c.w + x];
        const tx = at.x + x;
        const ty = at.y + y;
        if (v !== TRANSPARENT && this.inBounds([tx, ty])) pv.set(ty * w + tx, v);
      }
    }
    this.selection = clipRect({ x: at.x, y: at.y, w: c.w, h: c.h }, this.doc.width, this.doc.height);
    this.tool = 'select';
    this.commitValues(pv);
  }

  // ---------- AAアシスト ----------

  runAa(): void {
    this.aa = suggestAa(this.activeCel(), this.doc.width, this.doc.height, this.doc.palette).filter((s) =>
      this.insideSelection([s.x, s.y]),
    );
    this.emit('ui');
  }

  applyAa(): void {
    const pv = new Map<number, number>();
    for (const s of this.aa) pv.set(s.y * this.doc.width + s.x, s.value);
    this.aa = [];
    this.commitValues(pv);
  }

  clearAa(): void {
    if (!this.aa.length) return;
    this.aa = [];
    this.emit('ui');
  }
}

function normRect(a: Point, b: Point): Rect {
  const x = Math.min(a[0], b[0]);
  const y = Math.min(a[1], b[1]);
  return { x, y, w: Math.abs(a[0] - b[0]) + 1, h: Math.abs(a[1] - b[1]) + 1 };
}

function clipRect(r: Rect, w: number, h: number): Rect | null {
  const x0 = Math.max(0, r.x);
  const y0 = Math.max(0, r.y);
  const x1 = Math.min(w, r.x + r.w);
  const y1 = Math.min(h, r.y + r.h);
  if (x1 <= x0 || y1 <= y0) return null;
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}
