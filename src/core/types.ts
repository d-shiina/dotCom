/**
 * ドキュメントモデル。
 *
 * 設計方針（docs/DESIGN.md 参照）:
 * - レイヤー・フレームは順番ではなく固定IDで指す
 * - ピクセルはパレットのスロット番号で持つ（0 = 透明、1以上 = palette[n-1]）
 *   → パレットを変えると絵全体が非破壊で差し替わる
 * - ドキュメントの変更は必ず Op を通す
 */

export type Id = string;

/** 0xRRGGBB */
export type Rgb = number;

export interface Layer {
  id: Id;
  name: string;
  visible: boolean;
}

export interface Frame {
  id: Id;
  /** 表示時間（ミリ秒） */
  duration: number;
}

export interface Doc {
  width: number;
  height: number;
  palette: Rgb[];
  /** 下から上の順 */
  layers: Layer[];
  frames: Frame[];
  /** key = celKey(layerId, frameId)。値は width*height のスロット番号 */
  cels: Map<string, Uint8Array>;
}

export const TRANSPARENT = 0;

export function celKey(layerId: Id, frameId: Id): string {
  return `${layerId}/${frameId}`;
}

/** [x, y, before, after] */
export type PixelChange = [number, number, number, number];

export type OpBody =
  | {
      kind: 'setPixels';
      layerId: Id;
      frameId: Id;
      changes: PixelChange[];
    }
  | {
      kind: 'addLayer';
      layer: Layer;
      index: number;
      /** removeLayer を取り消したときに中身を戻すため */
      cels?: Record<Id, string>;
    }
  | {
      kind: 'removeLayer';
      layer: Layer;
      index: number;
      /** 復元用。frameId -> base64 化したセル。Session が適用直前に詰める */
      cels: Record<Id, string>;
    }
  | { kind: 'updateLayer'; layerId: Id; before: Partial<Layer>; after: Partial<Layer> }
  | { kind: 'setPaletteColor'; slot: number; before: Rgb; after: Rgb }
  /** 末尾に追加のみ（途中に挿入するとピクセルのスロット番号がずれるため） */
  | { kind: 'appendPaletteColors'; colors: Rgb[] }
  /** appendPaletteColors の逆操作。末尾から colors.length 個を外す */
  | { kind: 'truncatePalette'; colors: Rgb[] }
  | { kind: 'moveLayer'; layerId: Id; from: number; to: number }
  | {
      kind: 'addFrame';
      frame: Frame;
      index: number;
      /** 複製や removeFrame の取り消し用。layerId -> base64 化したセル */
      cels?: Record<Id, string>;
    }
  | {
      kind: 'removeFrame';
      frame: Frame;
      index: number;
      /** 復元用。Session が適用直前に詰める */
      cels: Record<Id, string>;
    }
  | { kind: 'moveFrame'; frameId: Id; from: number; to: number }
  | { kind: 'updateFrame'; frameId: Id; before: Partial<Frame>; after: Partial<Frame> }
  /**
   * キャンバスサイズ変更・パレットの並べ替えや削除・画像の取り込みなど、
   * 全体に及ぶ変更。前後の中身をまるごと持つ（重いが確実に戻せる）。
   */
  | { kind: 'replaceContent'; before: ContentSnapshot; after: ContentSnapshot };

export interface ContentSnapshot {
  width: number;
  height: number;
  palette: Rgb[];
  /** celKey -> base64 */
  cels: Record<string, string>;
}

/**
 * 操作の封筒。作者と作者ごとの通し番号を持つので、
 * 同じ操作が二重に届いても id で弾ける（共同編集への備え）。
 */
export type Op = OpBody & {
  id: string;
  author: string;
  seq: number;
  /** この操作が何かの取り消し/やり直しなら、元の操作の id */
  undoOf?: string;
  redoOf?: string;
};
