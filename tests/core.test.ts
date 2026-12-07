import { describe, expect, it } from 'vitest';
import { captureContent, captureFrameCels, createDoc, deserializeDoc, getCel, newId, serializeDoc } from '../src/core/document';
import { movePaletteSlot, removePaletteSlot, resizeCanvas } from '../src/core/transform';
import { Session } from '../src/core/session';
import { line, pushPixelPerfect, type Point } from '../src/core/stroke';
import type { Op } from '../src/core/types';

const pal = [0x000000, 0xffffff];

describe('Session', () => {
  it('取り消しとやり直しで元に戻る', () => {
    const doc = createDoc(4, 4, pal);
    const s = new Session(doc, 'a');
    const layerId = doc.layers[0].id;
    const frameId = doc.frames[0].id;
    s.commit({ kind: 'setPixels', layerId, frameId, changes: [[1, 1, 0, 2]] });
    expect(getCel(doc, layerId, frameId)[5]).toBe(2);
    s.undo();
    expect(getCel(doc, layerId, frameId)[5]).toBe(0);
    s.redo();
    expect(getCel(doc, layerId, frameId)[5]).toBe(2);
  });

  it('レイヤー削除の取り消しで中身も戻る', () => {
    const doc = createDoc(2, 2, pal);
    const s = new Session(doc, 'a');
    const layer = doc.layers[0];
    const frameId = doc.frames[0].id;
    s.commit({ kind: 'setPixels', layerId: layer.id, frameId, changes: [[0, 0, 0, 1]] });
    s.commit({ kind: 'removeLayer', layer: { ...layer }, index: 0, cels: {} });
    expect(doc.layers).toHaveLength(0);
    s.undo();
    expect(doc.layers).toHaveLength(1);
    expect(getCel(doc, layer.id, frameId)[0]).toBe(1);
  });

  it('同じ操作が二重に届いても一度だけ適用し、取り消しは自分の操作だけ', () => {
    const docA = createDoc(2, 2, pal);
    const docB = deserializeDoc(serializeDoc(docA));
    const a = new Session(docA, 'a');
    const b = new Session(docB, 'b');
    const layerId = docA.layers[0].id;
    const frameId = docA.frames[0].id;
    const opA = a.commit({ kind: 'setPixels', layerId, frameId, changes: [[0, 0, 0, 1]] });
    b.receive(opA);
    b.receive(opA);
    expect(b.log).toHaveLength(1);
    const opB = b.commit({ kind: 'setPixels', layerId, frameId, changes: [[1, 0, 0, 2]] });
    a.receive(opB);
    const undo = a.undo() as Op;
    b.receive(undo);
    // a の取り消しは a の描いた (0,0) だけを戻す
    for (const d of [docA, docB]) {
      expect(getCel(d, layerId, frameId)[0]).toBe(0);
      expect(getCel(d, layerId, frameId)[1]).toBe(2);
    }
  });

  it('パレット追加の取り消し', () => {
    const doc = createDoc(1, 1, pal);
    const s = new Session(doc, 'a');
    s.commit({ kind: 'appendPaletteColors', colors: [0xff0000, 0x00ff00] });
    expect(doc.palette).toHaveLength(4);
    s.undo();
    expect(doc.palette).toEqual(pal);
  });

  it('シリアライズして戻せる', () => {
    const doc = createDoc(3, 2, pal);
    const s = new Session(doc, 'a');
    s.commit({ kind: 'addLayer', layer: { id: newId(), name: 'x', visible: false }, index: 1 });
    s.commit({ kind: 'setPixels', layerId: doc.layers[0].id, frameId: doc.frames[0].id, changes: [[2, 1, 0, 1]] });
    const back = deserializeDoc(serializeDoc(doc));
    expect(back.layers).toEqual(doc.layers);
    expect([...getCel(back, doc.layers[0].id, doc.frames[0].id)]).toEqual([...getCel(doc, doc.layers[0].id, doc.frames[0].id)]);
  });
});

describe('stroke', () => {
  it('直線は両端を含む', () => {
    expect(line(0, 0, 3, 1)).toEqual([[0, 0], [1, 0], [2, 1], [3, 1]]);
  });

  it('ピクセルパーフェクトはL字の角を抜く', () => {
    const path: Point[] = [];
    for (const p of [[0, 0], [1, 0], [1, 1], [2, 1]] as Point[]) pushPixelPerfect(path, p);
    expect(path).toEqual([[0, 0], [1, 1], [2, 1]]);
  });
});

describe('frames & content', () => {
  it('フレームの複製・削除・取り消し', () => {
    const doc = createDoc(2, 2, pal);
    const s = new Session(doc, 'a');
    const layerId = doc.layers[0].id;
    const f0 = doc.frames[0].id;
    s.commit({ kind: 'setPixels', layerId, frameId: f0, changes: [[0, 0, 0, 1]] });
    const frame = { id: newId(), duration: 100 };
    s.commit({ kind: 'addFrame', frame, index: 1, cels: captureFrameCels(doc, f0) });
    expect(doc.frames).toHaveLength(2);
    expect(getCel(doc, layerId, frame.id)[0]).toBe(1);
    s.commit({ kind: 'removeFrame', frame, index: 1, cels: {} });
    expect(doc.frames).toHaveLength(1);
    s.undo();
    expect(getCel(doc, layerId, frame.id)[0]).toBe(1);
    s.commit({ kind: 'moveFrame', frameId: frame.id, from: 1, to: 0 });
    expect(doc.frames[0].id).toBe(frame.id);
    s.undo();
    expect(doc.frames[1].id).toBe(frame.id);
  });

  it('キャンバスのリサイズと取り消し', () => {
    const doc = createDoc(2, 2, pal);
    const s = new Session(doc, 'a');
    const layerId = doc.layers[0].id;
    const frameId = doc.frames[0].id;
    s.commit({ kind: 'setPixels', layerId, frameId, changes: [[1, 1, 0, 2]] });
    const before = captureContent(doc);
    s.commit({ kind: 'replaceContent', before, after: resizeCanvas(doc, 4, 4, 0, 0) });
    expect(doc.width).toBe(4);
    expect(getCel(doc, layerId, frameId)[1 * 4 + 1]).toBe(2);
    s.undo();
    expect(doc.width).toBe(2);
    expect(getCel(doc, layerId, frameId)[3]).toBe(2);
  });

  it('パレットの色を削除すると近い色に置き換わる', () => {
    const doc = createDoc(1, 1, [0x000000, 0xfefefe, 0xffffff]);
    const s = new Session(doc, 'a');
    const layerId = doc.layers[0].id;
    const frameId = doc.frames[0].id;
    s.commit({ kind: 'setPixels', layerId, frameId, changes: [[0, 0, 0, 2]] });
    s.commit({ kind: 'replaceContent', before: captureContent(doc), after: removePaletteSlot(doc, 1) });
    expect(doc.palette).toEqual([0x000000, 0xffffff]);
    expect(getCel(doc, layerId, frameId)[0]).toBe(2);
  });

  it('パレットの並べ替えで絵は変わらない', () => {
    const doc = createDoc(1, 1, [0x111111, 0x222222, 0x333333]);
    const s = new Session(doc, 'a');
    const layerId = doc.layers[0].id;
    const frameId = doc.frames[0].id;
    s.commit({ kind: 'setPixels', layerId, frameId, changes: [[0, 0, 0, 1]] });
    s.commit({ kind: 'replaceContent', before: captureContent(doc), after: movePaletteSlot(doc, 0, 2) });
    expect(doc.palette).toEqual([0x222222, 0x333333, 0x111111]);
    expect(doc.palette[getCel(doc, layerId, frameId)[0] - 1]).toBe(0x111111);
  });
});
