import { celKey, TRANSPARENT, type Doc, type Id, type Layer, type OpBody, type Rgb } from './types';

export function newId(): Id {
  return crypto.randomUUID();
}

export function createDoc(width: number, height: number, palette: Rgb[]): Doc {
  const layer: Layer = { id: newId(), name: 'レイヤー 1', visible: true };
  const frame = { id: newId(), duration: 100 };
  const doc: Doc = { width, height, palette: [...palette], layers: [layer], frames: [frame], cels: new Map() };
  doc.cels.set(celKey(layer.id, frame.id), new Uint8Array(width * height));
  return doc;
}

export function getCel(doc: Doc, layerId: Id, frameId: Id): Uint8Array {
  const key = celKey(layerId, frameId);
  let cel = doc.cels.get(key);
  if (!cel) {
    cel = new Uint8Array(doc.width * doc.height);
    doc.cels.set(key, cel);
  }
  return cel;
}

/** 操作をドキュメントに適用する。ドキュメントを変えるのはこの関数だけ。 */
export function applyOp(doc: Doc, op: OpBody): void {
  switch (op.kind) {
    case 'setPixels': {
      if (!doc.layers.some((l) => l.id === op.layerId)) return; // 他人に消されたレイヤーへの操作は無視
      const cel = getCel(doc, op.layerId, op.frameId);
      for (const [x, y, , after] of op.changes) {
        if (x < 0 || y < 0 || x >= doc.width || y >= doc.height) continue;
        cel[y * doc.width + x] = after;
      }
      return;
    }
    case 'addLayer': {
      if (doc.layers.some((l) => l.id === op.layer.id)) return;
      const index = Math.max(0, Math.min(op.index, doc.layers.length));
      doc.layers.splice(index, 0, { ...op.layer });
      if (op.cels) restoreLayerCels(doc, op.layer.id, op.cels);
      return;
    }
    case 'removeLayer': {
      const i = doc.layers.findIndex((l) => l.id === op.layer.id);
      if (i < 0) return;
      doc.layers.splice(i, 1);
      for (const f of doc.frames) doc.cels.delete(celKey(op.layer.id, f.id));
      return;
    }
    case 'updateLayer': {
      const layer = doc.layers.find((l) => l.id === op.layerId);
      if (layer) Object.assign(layer, op.after);
      return;
    }
    case 'setPaletteColor': {
      if (op.slot >= 0 && op.slot < doc.palette.length) doc.palette[op.slot] = op.after;
      return;
    }
    case 'appendPaletteColors': {
      doc.palette.push(...op.colors);
      return;
    }
    case 'truncatePalette': {
      doc.palette.length = Math.max(0, doc.palette.length - op.colors.length);
      return;
    }
  }
}

/** 逆操作を作る。取り消しは「逆操作を新しく積む」ことで実現する。 */
export function invertOp(op: OpBody): OpBody {
  switch (op.kind) {
    case 'setPixels':
      return {
        kind: 'setPixels',
        layerId: op.layerId,
        frameId: op.frameId,
        changes: op.changes.map(([x, y, b, a]) => [x, y, a, b]).reverse() as typeof op.changes,
      };
    case 'addLayer':
      return { kind: 'removeLayer', layer: op.layer, index: op.index, cels: {} };
    case 'removeLayer':
      return { kind: 'addLayer', layer: op.layer, index: op.index, cels: op.cels };
    case 'updateLayer':
      return { kind: 'updateLayer', layerId: op.layerId, before: op.after, after: op.before };
    case 'setPaletteColor':
      return { kind: 'setPaletteColor', slot: op.slot, before: op.after, after: op.before };
    case 'appendPaletteColors':
      return { kind: 'truncatePalette', colors: op.colors };
    case 'truncatePalette':
      return { kind: 'appendPaletteColors', colors: op.colors };
  }
}

/** removeLayer を復元できるよう、レイヤーの中身を取り出す。 */
export function captureLayerCels(doc: Doc, layerId: Id): Record<Id, string> {
  const out: Record<Id, string> = {};
  for (const f of doc.frames) {
    const cel = doc.cels.get(celKey(layerId, f.id));
    if (cel && cel.some((v) => v !== TRANSPARENT)) out[f.id] = bytesToBase64(cel);
  }
  return out;
}

export function restoreLayerCels(doc: Doc, layerId: Id, cels: Record<Id, string>): void {
  for (const [frameId, b64] of Object.entries(cels)) {
    doc.cels.set(celKey(layerId, frameId), base64ToBytes(b64));
  }
}

// ---- シリアライズ（保存・スナップショット用） ----

export interface DocJson {
  version: 1;
  width: number;
  height: number;
  palette: Rgb[];
  layers: Layer[];
  frames: Doc['frames'];
  cels: Record<string, string>;
}

export function serializeDoc(doc: Doc): DocJson {
  const cels: Record<string, string> = {};
  for (const [k, v] of doc.cels) cels[k] = bytesToBase64(v);
  return {
    version: 1,
    width: doc.width,
    height: doc.height,
    palette: [...doc.palette],
    layers: doc.layers.map((l) => ({ ...l })),
    frames: doc.frames.map((f) => ({ ...f })),
    cels,
  };
}

export function deserializeDoc(json: DocJson): Doc {
  if (json.version !== 1) throw new Error(`未対応のバージョン: ${json.version}`);
  const cels = new Map<string, Uint8Array>();
  for (const [k, v] of Object.entries(json.cels)) cels.set(k, base64ToBytes(v));
  return {
    width: json.width,
    height: json.height,
    palette: [...json.palette],
    layers: json.layers.map((l) => ({ ...l })),
    frames: json.frames.map((f) => ({ ...f })),
    cels,
  };
}

function bytesToBase64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(s);
}

function base64ToBytes(b64: string): Uint8Array {
  const s = atob(b64);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}
