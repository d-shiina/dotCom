import { suggestAa } from '../color/aa';
import { diagnose } from '../color/diagnose';
import { hex, labToLch, lchToRgbClamped, parseHex, rgbToOklab, type Lch } from '../color/oklab';
import { defaultRampOptions, generateRamp, type RampOptions } from '../color/ramp';
import { celKey } from '../core/types';
import { animationGif, framePng, pickFile, projectBlob, readImage, readProject, saveBlob, spriteSheetPng } from '../io/project';
import { drawCelThumb } from '../render/renderer';
import { CanvasView } from './canvas-view';
import { button, dialog, el, onSecondary, toast } from './dom';
import { Editor, type Tool } from './editor';
import { icon, type IconName } from './icons';

const TOOLS: { id: Tool; label: string; icon: IconName; key: string }[] = [
  { id: 'pencil', label: 'ペン', icon: 'pencil', key: 'B' },
  { id: 'eraser', label: '消しゴム', icon: 'eraser', key: 'E' },
  { id: 'fill', label: '塗りつぶし', icon: 'fill', key: 'G' },
  { id: 'shade', label: '陰影ブラシ', icon: 'shade', key: 'D' },
  { id: 'line', label: '直線', icon: 'line', key: 'L' },
  { id: 'rect', label: '四角', icon: 'rect', key: 'U' },
  { id: 'ellipse', label: '楕円', icon: 'ellipse', key: 'O' },
  { id: 'select', label: '選択', icon: 'select', key: 'M' },
  { id: 'picker', label: 'スポイト', icon: 'picker', key: 'I' },
];

const isMac = /Mac|iPhone|iPad/.test(navigator.platform);
const MOD = isMac ? '⌘' : 'Ctrl+';

type ToggleKey = 'showGrid' | 'onion' | 'precise' | 'pixelPerfect' | 'timelineOpen';

export class App {
  private ed = new Editor();
  private canvas: CanvasView;
  private root: HTMLElement;
  private parts: Record<'top' | 'tools' | 'opts' | 'side' | 'time' | 'strip', HTMLElement>;
  private sheetOpen = false;
  private rampOpts: RampOptions = { ...defaultRampOptions };
  private zoomLabel = el('span', { class: 'zoom-label', 'aria-live': 'polite' }, '');
  private swatchEls: HTMLElement[] = [];

  constructor(root: HTMLElement) {
    this.root = root;
    this.canvas = new CanvasView(this.ed);
    this.canvas.onZoom = (z) => (this.zoomLabel.textContent = `${z * 100}%`);
    this.parts = {
      top: el('header', { class: 'topbar' }),
      tools: el('nav', { class: 'tools', 'aria-label': 'ツール' }),
      opts: el('div', { class: 'options' }),
      side: el('aside', { class: 'side', 'aria-label': '色' }),
      time: el('section', { class: 'timeline', 'aria-label': 'タイムライン' }),
      strip: el('div', { class: 'strip' }),
    };
    root.replaceChildren(
      this.parts.top,
      this.parts.tools,
      this.parts.opts,
      el('main', { class: 'stage-wrap' }, this.canvas.el),
      this.parts.side,
      this.parts.time,
      this.parts.strip,
    );
    this.ed.subscribe((kind) => {
      if (kind !== 'view') this.render();
    });
    this.bindKeys();
    this.render();
  }

  private render(): void {
    this.root.classList.toggle('sheet-open', this.sheetOpen);
    this.root.classList.toggle('timeline-closed', !this.ed.timelineOpen);
    this.renderTop();
    this.renderTools();
    this.renderOptions();
    this.renderSide();
    this.renderTimeline();
    this.renderStrip();
  }

  private toggle(key: ToggleKey): void {
    this.ed[key] = !this.ed[key];
    this.ed.emit('ui');
    this.canvas.invalidate();
  }

  // ---------- 上のバー ----------

  private renderTop(): void {
    const ed = this.ed;
    this.zoomLabel.textContent = `${this.canvas.zoom * 100}%`;
    const minus = button({ label: '縮小', iconOnly: true, className: 'text-btn', onClick: () => this.canvas.zoomBy(0.5) });
    minus.textContent = '−';
    const plus = button({ label: '拡大', iconOnly: true, className: 'text-btn', onClick: () => this.canvas.zoomBy(2) });
    plus.textContent = '+';
    this.parts.top.replaceChildren(
      button({ label: 'ファイル', icon: 'menu', iconOnly: true, className: 'file-btn', onClick: (e) => this.fileMenu(e.currentTarget as HTMLElement) }),
      el('h1', { class: 'logo' }, 'dotCom'),
      el('span', { class: 'doc-size' }, `${ed.doc.width}×${ed.doc.height}`),
      el('span', { class: 'spacer' }),
      button({ label: '取り消し', icon: 'undo', iconOnly: true, shortcut: `${MOD}Z・2本指タップ`, disabled: !ed.session.canUndo, onClick: () => ed.undo() }),
      button({ label: 'やり直し', icon: 'redo', iconOnly: true, shortcut: `${MOD}Shift+Z・3本指タップ`, disabled: !ed.session.canRedo, onClick: () => ed.redo() }),
      el('span', { class: 'sep' }),
      el('div', { class: 'zoom' }, minus, this.zoomLabel, plus),
      button({ label: '全体を表示', icon: 'fit', iconOnly: true, shortcut: '0', onClick: () => this.canvas.fit() }),
      button({ label: 'グリッド', icon: 'grid', iconOnly: true, active: ed.showGrid, shortcut: `${MOD}'`, onClick: () => this.toggle('showGrid') }),
      button({ label: 'オニオンスキン（前後のフレームを薄く表示）', icon: 'onion', iconOnly: true, active: ed.onion, shortcut: 'F3', onClick: () => this.toggle('onion') }),
      button({ label: '精密タッチ（指より上に描く）', icon: 'finger', iconOnly: true, active: ed.precise, className: 'touch-only', onClick: () => this.toggle('precise') }),
    );
  }

  // ---------- ツール ----------

  private renderTools(): void {
    this.parts.tools.replaceChildren(
      ...TOOLS.map((t) =>
        button({ label: t.label, icon: t.icon, iconOnly: true, shortcut: t.key, active: this.ed.tool === t.id, onClick: () => this.setTool(t.id) }),
      ),
    );
  }

  private setTool(t: Tool): void {
    this.ed.tool = t;
    this.ed.emit('ui');
    this.canvas.invalidate(false);
  }

  /** 選んでいるツールの設定 */
  private renderOptions(): void {
    const ed = this.ed;
    const tool = TOOLS.find((t) => t.id === ed.tool)!;
    const items: Node[] = [el('span', { class: 'opt-title' }, tool.label)];
    const set = (fn: () => void) => () => {
      fn();
      ed.emit('ui');
    };
    if (['pencil', 'eraser', 'shade', 'line'].includes(ed.tool)) {
      const input = el('input', { type: 'range', min: '1', max: '16', value: `${ed.brushSize}`, 'aria-label': 'ブラシの大きさ' });
      const out = el('output', {}, `${ed.brushSize}px`);
      input.addEventListener('input', () => {
        ed.brushSize = Number(input.value);
        out.textContent = `${ed.brushSize}px`;
      });
      input.addEventListener('change', () => ed.emit('ui'));
      items.push(el('label', { class: 'opt size' }, el('span', {}, '大きさ'), input, out));
    }
    if (ed.tool === 'pencil') {
      items.push(button({ label: 'ピクセルパーフェクト', icon: 'pixelPerfect', active: ed.pixelPerfect, onClick: () => this.toggle('pixelPerfect') }));
    }
    if (ed.tool === 'shade') {
      items.push(
        el(
          'div',
          { class: 'seg' },
          button({ label: '暗く', active: ed.shadeDir === 'darker', onClick: set(() => (ed.shadeDir = 'darker')) }),
          button({ label: '明るく', active: ed.shadeDir === 'lighter', onClick: set(() => (ed.shadeDir = 'lighter')) }),
        ),
        el('span', { class: 'hint' }, 'なぞった色をパレットのランプに沿って1段ずつ変える'),
      );
    }
    if (ed.tool === 'rect' || ed.tool === 'ellipse') {
      items.push(
        el(
          'div',
          { class: 'seg' },
          button({ label: '輪郭', active: !ed.shapeFilled, onClick: set(() => (ed.shapeFilled = false)) }),
          button({ label: '塗り', active: ed.shapeFilled, onClick: set(() => (ed.shapeFilled = true)) }),
        ),
      );
    }
    if (ed.tool === 'fill') {
      items.push(
        el(
          'div',
          { class: 'seg' },
          button({ label: 'つながった範囲', active: ed.fillContiguous, onClick: set(() => (ed.fillContiguous = true)) }),
          button({ label: '同じ色すべて', active: !ed.fillContiguous, onClick: set(() => (ed.fillContiguous = false)) }),
        ),
      );
    }
    if (ed.tool === 'select' || ed.selection) {
      items.push(
        el(
          'div',
          { class: 'group' },
          button({ label: '左右反転', icon: 'flipH', iconOnly: true, shortcut: 'Shift+H', onClick: () => ed.flip('h') }),
          button({ label: '上下反転', icon: 'flipV', iconOnly: true, shortcut: 'Shift+V', onClick: () => ed.flip('v') }),
          button({ label: '90度回転', icon: 'rotate', iconOnly: true, shortcut: 'R', onClick: () => ed.rotate90() }),
          button({ label: 'コピー', icon: 'copy', iconOnly: true, shortcut: `${MOD}C`, onClick: () => (ed.copy(), toast('コピーした')) }),
          button({ label: '貼り付け', icon: 'download', iconOnly: true, shortcut: `${MOD}V`, disabled: !ed.clipboard, onClick: () => ed.paste() }),
          button({ label: '消去', icon: 'trash', iconOnly: true, shortcut: 'Delete', onClick: () => ed.clearSelection() }),
          button({ label: ed.selection ? '選択解除' : 'すべて選択', onClick: () => (ed.selection ? ed.deselect() : ed.selectAll()) }),
        ),
      );
    }
    if (ed.tool !== 'picker' && ed.tool !== 'select') {
      items.push(
        el(
          'div',
          { class: 'group' },
          button({ label: '左右対称', icon: 'symX', iconOnly: true, active: ed.symmetry.x, onClick: set(() => (ed.symmetry.x = !ed.symmetry.x)) }),
          button({ label: '上下対称', icon: 'symY', iconOnly: true, active: ed.symmetry.y, onClick: set(() => (ed.symmetry.y = !ed.symmetry.y)) }),
        ),
      );
    }
    this.parts.opts.replaceChildren(...items);
  }

  // ---------- 色のパネル ----------

  private renderSide(): void {
    this.parts.side.replaceChildren(
      el(
        'div',
        { class: 'sheet-grip' },
        el('span', {}, '色'),
        button({ label: '閉じる', icon: 'close', iconOnly: true, onClick: () => this.setSheet(false) }),
      ),
      this.colorSection(),
      this.paletteSection(),
      this.rampSection(),
      this.checkSection(),
    );
  }

  private setSheet(open: boolean): void {
    this.sheetOpen = open;
    this.render();
  }

  private currentChips(openSheet: boolean): HTMLElement {
    const ed = this.ed;
    const chip = (slot: number, cls: string, label: string) => {
      const b = el('button', { type: 'button', class: `chip ${cls}`, title: label, 'aria-label': label });
      b.style.background = hex(ed.doc.palette[slot]);
      if (openSheet) b.addEventListener('click', () => this.setSheet(!this.sheetOpen));
      else if (cls === 'secondary') b.addEventListener('click', () => ed.swapColors());
      return b;
    };
    return el(
      'div',
      { class: 'chips' },
      chip(ed.secondary, 'secondary', `サブの色（スロット ${ed.secondary + 1}）`),
      chip(ed.primary, 'primary', `メインの色（スロット ${ed.primary + 1}）`),
    );
  }

  /** OKLCH のスライダーで、メインの色のスロットを直接編集する */
  private colorSection(): HTMLElement {
    const ed = this.ed;
    const slot = ed.primary;
    const original = ed.doc.palette[slot];
    let lch: Lch = labToLch(rgbToOklab(original));
    const hexInput = el('input', { type: 'text', class: 'hex', value: hex(original), 'aria-label': '16進数の色', spellcheck: 'false' });
    const sliders: { key: keyof Lch; label: string; min: number; max: number; step: number; input?: HTMLInputElement; out?: HTMLElement }[] = [
      { key: 'L', label: '明るさ', min: 0, max: 1, step: 0.005 },
      { key: 'C', label: '鮮やかさ', min: 0, max: 0.37, step: 0.002 },
      { key: 'h', label: '色相', min: 0, max: 360, step: 1 },
    ];
    const paint = () => {
      const rgb = lchToRgbClamped(lch);
      hexInput.value = hex(rgb);
      for (const s of sliders) {
        const stops: string[] = [];
        for (let i = 0; i <= 12; i++) stops.push(hex(lchToRgbClamped({ ...lch, [s.key]: s.min + ((s.max - s.min) * i) / 12 })));
        s.input!.style.setProperty('--track', `linear-gradient(to right, ${stops.join(',')})`);
        s.out!.textContent = s.key === 'h' ? `${Math.round(lch.h)}°` : lch[s.key].toFixed(2);
      }
      return rgb;
    };
    // 動かしている間は見た目だけ変え、離したときに1つの操作として記録する
    const live = () => {
      const rgb = paint();
      ed.doc.palette[slot] = rgb;
      this.canvas.invalidate();
      this.updateSwatches();
    };
    const commit = () => {
      const rgb = ed.doc.palette[slot];
      ed.doc.palette[slot] = original;
      ed.setPaletteColor(slot, rgb, original);
    };
    const rows = sliders.map((s) => {
      s.input = el('input', { type: 'range', class: 'gradient', min: `${s.min}`, max: `${s.max}`, step: `${s.step}`, value: `${lch[s.key]}`, 'aria-label': s.label });
      s.out = el('output', {});
      s.input.addEventListener('input', () => {
        lch = { ...lch, [s.key]: Number(s.input!.value) };
        live();
      });
      s.input.addEventListener('change', commit);
      return el('label', { class: 'slider-row' }, el('span', {}, s.label), s.input, s.out);
    });
    hexInput.addEventListener('change', () => {
      try {
        ed.setPaletteColor(slot, parseHex(hexInput.value), original);
      } catch {
        hexInput.value = hex(original);
        toast('#rrggbb の形で入力してね');
      }
    });
    paint();
    return el(
      'section',
      { class: 'panel color' },
      el(
        'div',
        { class: 'color-head' },
        this.currentChips(false),
        el('div', { class: 'color-meta' }, el('span', { class: 'slot-no' }, `スロット ${slot + 1}`), hexInput),
        button({ label: 'メインとサブを入れ替え', icon: 'swap', iconOnly: true, shortcut: 'X', onClick: () => ed.swapColors() }),
      ),
      ...rows,
    );
  }

  private updateSwatches(): void {
    const pal = this.ed.doc.palette;
    this.swatchEls.forEach((s) => (s.style.background = hex(pal[Number(s.dataset.slot)])));
    this.root.querySelectorAll<HTMLElement>('.chip.primary').forEach((c) => (c.style.background = hex(pal[this.ed.primary])));
  }

  private swatch(i: number, cls = 'swatch'): HTMLButtonElement {
    const ed = this.ed;
    const rgb = ed.doc.palette[i];
    const sw = el('button', { type: 'button', class: cls, role: 'option', 'data-slot': `${i}`, title: `${i + 1}: ${hex(rgb)}`, 'aria-label': `スロット ${i + 1} ${hex(rgb)}` });
    sw.style.background = hex(rgb);
    if (i === ed.primary) {
      sw.classList.add('is-primary');
      sw.setAttribute('aria-selected', 'true');
    }
    if (i === ed.secondary) sw.classList.add('is-secondary');
    sw.addEventListener('click', () => ed.setColor(i));
    onSecondary(sw, () => ed.setColor(i, 'secondary'));
    this.swatchEls.push(sw);
    return sw;
  }

  private paletteSection(): HTMLElement {
    const ed = this.ed;
    this.swatchEls = [];
    const grid = el('div', { class: 'palette-grid', role: 'listbox', 'aria-label': 'パレット' }, ...ed.doc.palette.map((_, i) => this.swatch(i)));
    const left = button({ label: 'メインの色を左へ', iconOnly: true, className: 'text-btn', onClick: () => ed.moveColor(ed.primary, ed.primary - 1) });
    left.textContent = '←';
    const right = button({ label: 'メインの色を右へ', iconOnly: true, className: 'text-btn', onClick: () => ed.moveColor(ed.primary, ed.primary + 1) });
    right.textContent = '→';
    return el(
      'section',
      { class: 'panel' },
      el(
        'div',
        { class: 'panel-head' },
        el('h2', {}, 'パレット', el('small', {}, `${ed.doc.palette.length}色`)),
        el(
          'div',
          { class: 'group' },
          left,
          right,
          button({ label: 'メインの色を複製して追加', icon: 'plus', iconOnly: true, onClick: () => ed.addColors([ed.doc.palette[ed.primary]]) }),
          button({ label: 'メインの色を削除（使っている所は近い色に置き換え）', icon: 'trash', iconOnly: true, onClick: () => ed.removeColor(ed.primary) }),
        ),
      ),
      grid,
      el('p', { class: 'hint' }, 'タップでメイン、右クリック・長押しでサブ。'),
    );
  }

  private rampSection(): HTMLElement {
    const ed = this.ed;
    const base = ed.doc.palette[ed.primary];
    const preview = el('div', { class: 'ramp' });
    const paint = () => {
      const ramp = generateRamp(base, this.rampOpts);
      preview.replaceChildren(
        ...ramp.map((c) => {
          const s = el('span', { class: c === base ? 'ramp-cell base' : 'ramp-cell', title: hex(c) });
          s.style.background = hex(c);
          return s;
        }),
      );
      return ramp;
    };
    const slider = (label: string, key: keyof RampOptions, min: number, max: number, step: number) => {
      const input = el('input', { type: 'range', min: `${min}`, max: `${max}`, step: `${step}`, value: `${this.rampOpts[key]}`, 'aria-label': label });
      const out = el('output', {}, `${this.rampOpts[key]}`);
      input.addEventListener('input', () => {
        this.rampOpts = { ...this.rampOpts, [key]: Number(input.value) };
        out.textContent = `${this.rampOpts[key]}`;
        paint();
      });
      return el('label', { class: 'slider-row' }, el('span', {}, label), input, out);
    };
    paint();
    return el(
      'details',
      { class: 'panel', open: '' },
      el('summary', {}, el('h2', {}, 'ランプを作る')),
      el('p', { class: 'hint' }, 'メインの色から、影は青紫・光は黄の方向へ色相をずらした段階色を作る。'),
      preview,
      slider('段数', 'steps', 2, 9, 1),
      slider('明るさの幅', 'lightnessSpan', 0.05, 0.5, 0.01),
      slider('色相のずれ', 'hueShift', 0, 60, 1),
      slider('彩度の落とし', 'chromaFalloff', 0, 1, 0.05),
      el(
        'div',
        { class: 'row' },
        button({ label: 'パレットに追加', className: 'primary', onClick: () => ed.addColors(paint().filter((c) => c !== base)) }),
        button({ label: '初期値に戻す', onClick: () => ((this.rampOpts = { ...defaultRampOptions }), this.renderSide()) }),
      ),
    );
  }

  private checkSection(): HTMLElement {
    const ed = this.ed;
    const issues = diagnose(ed.doc);
    const dups = issues.filter((i) => i.kind === 'nearDuplicate');
    const unused = issues.filter((i) => i.kind === 'unused').length;
    const cel = ed.doc.cels.get(celKey(ed.layerId, ed.frameId));
    const aaCount = cel ? suggestAa(cel, ed.doc.width, ed.doc.height, ed.doc.palette).length : 0;
    const sw = (slot: number) => {
      const b = el('button', { type: 'button', class: 'swatch small', title: `スロット ${slot + 1}` });
      b.style.background = hex(ed.doc.palette[slot]);
      b.addEventListener('click', () => ed.setColor(slot));
      return b;
    };
    return el(
      'details',
      { class: 'panel', open: '' },
      el('summary', {}, el('h2', {}, 'AAとパレットのチェック')),
      el(
        'div',
        { class: 'aa-row' },
        el('div', {}, el('strong', {}, 'AAアシスト'), el('span', { class: 'beta' }, 'β'), el('p', { class: 'hint' }, `いまのセルで段差をなめらかにできる場所: ${aaCount}か所`)),
        ed.aa.length
          ? el(
              'div',
              { class: 'group' },
              button({ label: `${ed.aa.length}か所に置く`, className: 'primary', onClick: () => ed.applyAa() }),
              button({ label: 'やめる', onClick: () => ed.clearAa() }),
            )
          : button({ label: '提案を見る', icon: 'sparkle', disabled: aaCount === 0, onClick: () => ed.runAa() }),
      ),
      el('h3', {}, `見分けにくい色の組: ${dups.length}`),
      ...dups.slice(0, 6).map((d) =>
        d.kind === 'nearDuplicate'
          ? el('div', { class: 'row' }, sw(d.slots[0]), sw(d.slots[1]), button({ label: '1色にまとめる', onClick: () => ed.mergeColors(d.slots[0], d.slots[1]) }))
          : el('span'),
      ),
      el('p', { class: 'hint' }, `まだ使っていない色: ${unused}色`),
    );
  }

  // ---------- タイムライン ----------

  private renderTimeline(): void {
    const ed = this.ed;
    const doc = ed.doc;
    const fi = ed.frameIndex;
    const frame = doc.frames[fi];
    const dur = el('input', { type: 'number', min: '10', max: '10000', step: '10', value: `${frame.duration}`, 'aria-label': 'フレームの長さ（ミリ秒）' });
    dur.addEventListener('change', () => ed.setFrameDuration(Number(dur.value)));
    const back = button({ label: 'フレームを前へ移動', iconOnly: true, className: 'text-btn', disabled: fi === 0, onClick: () => ed.moveFrame(-1) });
    back.textContent = '◂';
    const fwd = button({ label: 'フレームを後ろへ移動', iconOnly: true, className: 'text-btn', disabled: fi === doc.frames.length - 1, onClick: () => ed.moveFrame(1) });
    fwd.textContent = '▸';

    const head = el(
      'div',
      { class: 'tl-head' },
      button({ label: ed.timelineOpen ? 'タイムラインをたたむ' : 'タイムラインを開く', icon: 'film', iconOnly: true, active: ed.timelineOpen, onClick: () => this.toggle('timelineOpen') }),
      el('span', { class: 'tl-pos' }, `${fi + 1}/${doc.frames.length}`),
      el(
        'div',
        { class: 'group transport' },
        button({ label: '前のフレーム', icon: 'prev', iconOnly: true, shortcut: ',', onClick: () => ed.gotoFrame(-1) }),
        button({ label: ed.playing ? '停止' : '再生', icon: ed.playing ? 'pause' : 'play', iconOnly: true, active: ed.playing, shortcut: 'Enter', className: 'play', onClick: () => ed.togglePlay() }),
        button({ label: '次のフレーム', icon: 'next', iconOnly: true, shortcut: '.', onClick: () => ed.gotoFrame(1) }),
      ),
      el(
        'div',
        { class: 'group' },
        button({ label: 'フレームを複製', icon: 'copy', iconOnly: true, shortcut: 'Alt+N', onClick: () => ed.addFrame(true) }),
        button({ label: '空のフレームを追加', icon: 'plus', iconOnly: true, onClick: () => ed.addFrame(false) }),
        button({ label: 'フレームを削除', icon: 'trash', iconOnly: true, disabled: doc.frames.length <= 1, onClick: () => ed.removeFrame() }),
        back,
        fwd,
      ),
      el('label', { class: 'dur', title: 'このフレームの長さ' }, dur, el('span', {}, 'ms')),
    );

    if (!ed.timelineOpen) {
      this.parts.time.replaceChildren(head);
      return;
    }

    // 行 = レイヤー（上が手前）、列 = フレーム
    const up = button({ label: 'レイヤーを上へ', iconOnly: true, className: 'text-btn', onClick: () => ed.moveLayer(1) });
    up.textContent = '▴';
    const down = button({ label: 'レイヤーを下へ', iconOnly: true, className: 'text-btn', onClick: () => ed.moveLayer(-1) });
    down.textContent = '▾';
    const grid = el('div', { class: 'tl-grid' });
    grid.style.setProperty('--frames', `${doc.frames.length}`);
    grid.append(
      el(
        'div',
        { class: 'tl-corner' },
        button({ label: 'レイヤーを追加', icon: 'plus', iconOnly: true, shortcut: 'Shift+N', onClick: () => ed.addLayer() }),
        button({ label: 'レイヤーを複製', icon: 'copy', iconOnly: true, onClick: () => ed.duplicateLayer() }),
        button({ label: 'レイヤーを削除', icon: 'trash', iconOnly: true, disabled: doc.layers.length <= 1, onClick: () => ed.removeLayer() }),
        up,
        down,
      ),
    );
    doc.frames.forEach((f, i) => {
      const h = el('button', { type: 'button', class: i === fi ? 'tl-frame current' : 'tl-frame', title: `${f.duration}ms` }, `${i + 1}`);
      h.addEventListener('click', () => ed.selectCel(ed.layerId, f.id));
      grid.append(h);
    });
    for (const layer of [...doc.layers].reverse()) {
      const isActive = layer.id === ed.layerId;
      const name = el('button', { type: 'button', class: 'tl-name', title: 'ダブルクリック・長押しで名前を変更' }, layer.name);
      name.addEventListener('click', () => ed.selectCel(layer.id, ed.frameId));
      name.addEventListener('dblclick', () => this.renameLayer(layer.id, layer.name));
      onSecondary(name, () => this.renameLayer(layer.id, layer.name));
      grid.append(
        el(
          'div',
          { class: isActive ? 'tl-layer active' : 'tl-layer' },
          button({ label: layer.visible ? '隠す' : '表示する', icon: layer.visible ? 'eye' : 'eyeOff', iconOnly: true, onClick: () => ed.toggleLayer(layer.id) }),
          name,
        ),
      );
      doc.frames.forEach((f, i) => {
        const cel = doc.cels.get(celKey(layer.id, f.id));
        const cls = ['tl-cel'];
        if (f.id === ed.frameId) cls.push('col');
        if (isActive) cls.push('row');
        if (isActive && f.id === ed.frameId) cls.push('current');
        if (!layer.visible) cls.push('hidden-layer');
        const cell = el('button', { type: 'button', class: cls.join(' '), 'aria-label': `${layer.name} フレーム${i + 1}` });
        if (cel && cel.some((v) => v)) {
          const c = el('canvas', {});
          drawCelThumb(c, doc, cel);
          cell.append(c);
        }
        cell.addEventListener('click', () => ed.selectCel(layer.id, f.id));
        grid.append(cell);
      });
    }
    const scroll = el('div', { class: 'tl-scroll' }, grid);
    this.parts.time.replaceChildren(head, scroll);
    const cur = grid.querySelector<HTMLElement>('.tl-frame.current');
    if (cur) requestAnimationFrame(() => cur.scrollIntoView({ block: 'nearest', inline: 'nearest' }));
  }

  private renameLayer(id: string, current: string): void {
    const input = el('input', { type: 'text', value: current, 'aria-label': 'レイヤー名' });
    dialog('レイヤー名を変える', [input], [
      { label: 'キャンセル', onClick: () => {} },
      { label: '変える', primary: true, onClick: () => this.ed.renameLayer(id, input.value.trim()) },
    ]);
  }

  // ---------- スマホ用: 下のパレット帯 ----------

  private renderStrip(): void {
    const ed = this.ed;
    const row = el('div', { class: 'strip-swatches', role: 'listbox', 'aria-label': 'パレット' }, ...ed.doc.palette.map((_, i) => this.swatch(i)));
    this.parts.strip.replaceChildren(
      this.currentChips(true),
      row,
      button({ label: '色のパネル', icon: 'palette', iconOnly: true, active: this.sheetOpen, onClick: () => this.setSheet(!this.sheetOpen) }),
    );
    const sel = row.querySelector<HTMLElement>('.is-primary');
    if (sel) requestAnimationFrame(() => sel.scrollIntoView({ block: 'nearest', inline: 'nearest' }));
  }

  // ---------- ファイル ----------

  private fileMenu(anchor: HTMLElement): void {
    const ed = this.ed;
    document.querySelector('.menu')?.remove();
    const close = () => menu.remove();
    const item = (label: string, ic: IconName, fn: () => void | Promise<void>, hint?: string) => {
      const b = el('button', { type: 'button', class: 'menu-item', role: 'menuitem' }, icon(ic), el('span', {}, label), hint ? el('kbd', {}, hint) : null);
      b.addEventListener('click', async () => {
        close();
        try {
          await fn();
        } catch (err) {
          toast(err instanceof Error ? err.message : String(err));
        }
      });
      return b;
    };
    const menu = el(
      'div',
      { class: 'menu', role: 'menu' },
      item('新しく作る', 'plus', () => this.newDialog()),
      item('開く', 'open', async () => {
        const f = await pickFile('.dotcom,.json,application/json');
        if (!f) return;
        ed.setDoc(await readProject(f));
        this.canvas.fit();
      }),
      item('保存する', 'download', () => saveBlob(projectBlob(ed.doc), 'dotcom.dotcom'), `${MOD}S`),
      item('画像を取り込む', 'open', async () => {
        const f = await pickFile('image/*');
        if (!f) return;
        ed.importImage(await readImage(f));
        this.canvas.fit();
        toast(`${ed.doc.palette.length}色のパレットで取り込んだ`);
      }),
      el('hr'),
      item('PNGで書き出す', 'download', () => this.exportDialog('png')),
      item('GIFアニメで書き出す', 'film', () => this.exportDialog('gif')),
      item('スプライトシートで書き出す', 'palette2', () => this.exportDialog('sheet')),
      el('hr'),
      item('キャンバスのサイズ', 'fit', () => this.resizeDialog()),
      item('ショートカット', 'menu', () => this.shortcutsDialog(), '?'),
    );
    document.body.append(menu);
    const r = anchor.getBoundingClientRect();
    menu.style.left = `${Math.max(8, r.left)}px`;
    menu.style.top = `${r.bottom + 6}px`;
    (menu.querySelector('button') as HTMLElement).focus();
    const off = (e: Event) => {
      if (e instanceof KeyboardEvent && e.key !== 'Escape') return;
      if (e instanceof PointerEvent && menu.contains(e.target as Node)) return;
      close();
      window.removeEventListener('pointerdown', off, true);
      window.removeEventListener('keydown', off, true);
    };
    setTimeout(() => {
      window.addEventListener('pointerdown', off, true);
      window.addEventListener('keydown', off, true);
    });
  }

  private sizeInputs(w: number, h: number) {
    const wi = el('input', { type: 'number', min: '1', max: '512', value: `${w}`, 'aria-label': '幅' });
    const hi = el('input', { type: 'number', min: '1', max: '512', value: `${h}`, 'aria-label': '高さ' });
    const read = () => ({
      w: Math.max(1, Math.min(512, Math.round(Number(wi.value) || w))),
      h: Math.max(1, Math.min(512, Math.round(Number(hi.value) || h))),
    });
    return { row: el('div', { class: 'size-row' }, wi, el('span', {}, '×'), hi, el('span', { class: 'hint' }, 'ドット')), read, wi, hi };
  }

  private newDialog(): void {
    const s = this.sizeInputs(this.ed.doc.width, this.ed.doc.height);
    const presets = el(
      'div',
      { class: 'group wrap' },
      ...[16, 24, 32, 48, 64, 128].map((n) => button({ label: `${n}×${n}`, onClick: () => ((s.wi.value = `${n}`), (s.hi.value = `${n}`)) })),
    );
    const keep = el('input', { type: 'checkbox', checked: '' });
    dialog('新しく作る', [presets, s.row, el('label', { class: 'check' }, keep, el('span', {}, 'いまのパレットを使う'))], [
      { label: 'キャンセル', onClick: () => {} },
      {
        label: '作る',
        primary: true,
        onClick: () => {
          const { w, h } = s.read();
          this.ed.newDocument(w, h, keep.checked);
          this.canvas.fit();
        },
      },
    ]);
  }

  private resizeDialog(): void {
    const s = this.sizeInputs(this.ed.doc.width, this.ed.doc.height);
    let anchor: [number, number] = [0.5, 0.5];
    const grid = el('div', { class: 'anchor-grid', role: 'radiogroup', 'aria-label': '絵を寄せる位置' });
    const paint = () =>
      grid.querySelectorAll('button').forEach((b, i) => b.classList.toggle('active', (i % 3) / 2 === anchor[0] && Math.floor(i / 3) / 2 === anchor[1]));
    for (let i = 0; i < 9; i++) {
      const b = el('button', { type: 'button', 'aria-label': `位置 ${i + 1}` });
      b.addEventListener('click', () => {
        anchor = [(i % 3) / 2, Math.floor(i / 3) / 2];
        paint();
      });
      grid.append(b);
    }
    paint();
    dialog('キャンバスのサイズ', [s.row, el('p', { class: 'hint' }, '絵を寄せる位置'), grid], [
      { label: 'キャンセル', onClick: () => {} },
      {
        label: '変える',
        primary: true,
        onClick: () => {
          const { w, h } = s.read();
          this.ed.resize(w, h, anchor[0], anchor[1]);
          this.canvas.fit();
        },
      },
    ]);
  }

  private exportDialog(kind: 'png' | 'gif' | 'sheet'): void {
    const ed = this.ed;
    let scale = kind === 'png' ? 8 : 4;
    const scales = el('div', { class: 'seg' });
    const paint = () => scales.replaceChildren(...[1, 2, 4, 8, 16].map((n) => button({ label: `×${n}`, active: scale === n, onClick: () => ((scale = n), paint()) })));
    paint();
    const titles = { png: 'PNGで書き出す', gif: 'GIFアニメで書き出す', sheet: 'スプライトシートで書き出す' };
    dialog(titles[kind], [el('p', { class: 'hint' }, '拡大の倍率。ドットはぼかさずに拡大する。'), scales], [
      { label: 'キャンセル', onClick: () => {} },
      {
        label: '書き出す',
        primary: true,
        onClick: () => {
          const run = async () => {
            if (kind === 'png') await saveBlob(await framePng(ed.doc, ed.frameId, scale), `dotcom-${ed.frameIndex + 1}.png`);
            if (kind === 'gif') await saveBlob(animationGif(ed.doc, scale), 'dotcom.gif');
            if (kind === 'sheet') await saveBlob(await spriteSheetPng(ed.doc, scale), 'dotcom-sheet.png');
          };
          run().catch((e) => toast(String(e)));
        },
      },
    ]);
  }

  private shortcutsDialog(): void {
    const rows: [string, string][] = [
      ...TOOLS.map((t) => [t.label, t.key] as [string, string]),
      ['取り消し / やり直し', `${MOD}Z / ${MOD}Shift+Z`],
      ['メインとサブの色を入れ替え', 'X'],
      ['ブラシを小さく / 大きく', '[ / ]'],
      ['再生 / 停止', 'Enter'],
      ['前 / 次のフレーム', ', / .'],
      ['フレームを複製', 'Alt+N'],
      ['レイヤーを追加', 'Shift+N'],
      ['すべて選択 / 選択解除', `${MOD}A / ${MOD}D`],
      ['コピー / 切り取り / 貼り付け', `${MOD}C / ${MOD}X / ${MOD}V`],
      ['左右反転 / 上下反転 / 回転', 'Shift+H / Shift+V / R'],
      ['全体を表示', '0'],
      ['表示を動かす', 'Space+ドラッグ・中ボタン'],
      ['拡大・縮小', 'ホイール・ピンチ'],
      ['サブの色で描く', '右クリック'],
    ];
    dialog('ショートカット', [el('table', { class: 'keys' }, ...rows.map(([a, b]) => el('tr', {}, el('td', {}, a), el('td', {}, el('kbd', {}, b)))))], [
      { label: '閉じる', primary: true, onClick: () => {} },
    ]);
  }

  // ---------- キーボード ----------

  private bindKeys(): void {
    window.addEventListener('keydown', (e) => {
      const target = e.target as HTMLElement;
      if (target.closest('input, textarea, select') || document.querySelector('.modal-backdrop')) return;
      const ed = this.ed;
      const mod = e.ctrlKey || e.metaKey;
      const k = e.key.toLowerCase();
      const done = () => e.preventDefault();
      if (mod) {
        const map: Record<string, () => void> = {
          z: () => (e.shiftKey ? ed.redo() : ed.undo()),
          y: () => ed.redo(),
          a: () => ed.selectAll(),
          d: () => ed.deselect(),
          c: () => ed.copy(),
          x: () => ed.cut(),
          v: () => ed.paste(),
          s: () => void saveBlob(projectBlob(ed.doc), 'dotcom.dotcom'),
          "'": () => this.toggle('showGrid'),
        };
        if (map[k]) {
          map[k]();
          done();
        }
        return;
      }
      if (e.altKey && k === 'n') return (ed.addFrame(true), done());
      if (e.shiftKey && k === 'n') return (ed.addLayer(), done());
      if (e.shiftKey && k === 'h') return (ed.flip('h'), done());
      if (e.shiftKey && k === 'v') return (ed.flip('v'), done());
      const tool = TOOLS.find((t) => t.key.toLowerCase() === k);
      if (tool && !e.shiftKey && !e.altKey) return (this.setTool(tool.id), done());
      switch (e.key) {
        case 'x':
          return (ed.swapColors(), done());
        case '[':
          ed.brushSize = Math.max(1, ed.brushSize - 1);
          return (ed.emit('ui'), done());
        case ']':
          ed.brushSize = Math.min(16, ed.brushSize + 1);
          return (ed.emit('ui'), done());
        case 'Enter':
          return (ed.togglePlay(), done());
        case ',':
          return (ed.gotoFrame(-1), done());
        case '.':
          return (ed.gotoFrame(1), done());
        case 'r':
          return (ed.rotate90(), done());
        case 'Delete':
        case 'Backspace':
          return (ed.clearSelection(), done());
        case 'Escape':
          ed.clearAa();
          return ed.deselect();
        case '0':
          return (this.canvas.fit(), done());
        case 'F3':
          return (this.toggle('onion'), done());
        case '?':
          return (this.shortcutsDialog(), done());
      }
    });
  }
}
