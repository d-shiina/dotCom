import { applyOp, captureFrameCels, captureLayerCels, invertOp } from './document';
import type { Doc, Op, OpBody } from './types';

/**
 * 操作の送受信口。1人用ではつながず、ルーム（お絵描きチャット）では
 * WebSocket などの実装を差し込む。
 */
export interface Transport {
  send(op: Op): void;
  onReceive(handler: (op: Op) => void): void;
}

type Listener = (op: Op, origin: 'local' | 'remote') => void;

/**
 * ドキュメントと操作ログを持ち、操作の適用・取り消し・同期をまとめる。
 * - ツールやUIは commit() で操作を出すだけ
 * - 取り消しは自分の操作だけが対象で、逆操作を新しく積む
 * - 同じ id の操作は一度しか適用しない
 */
export class Session {
  readonly doc: Doc;
  readonly author: string;
  readonly log: Op[] = [];
  private seq = 0;
  private applied = new Set<string>();
  private undoStack: Op[] = [];
  private redoStack: Op[] = [];
  private listeners = new Set<Listener>();
  private transport?: Transport;

  constructor(doc: Doc, author: string, transport?: Transport) {
    this.doc = doc;
    this.author = author;
    this.transport = transport;
    transport?.onReceive((op) => this.receive(op));
  }

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  commit(body: OpBody): Op {
    const op = this.stamp(body);
    this.applyLocal(op);
    this.undoStack.push(op);
    this.redoStack.length = 0;
    return op;
  }

  receive(op: Op): void {
    if (this.applied.has(op.id)) return;
    this.applied.add(op.id);
    applyOp(this.doc, op);
    this.log.push(op);
    this.emit(op, 'remote');
  }

  get canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  get canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  undo(): Op | undefined {
    const target = this.undoStack.pop();
    if (!target) return undefined;
    const op = { ...this.stamp(invertOp(target)), undoOf: target.id };
    this.applyLocal(op);
    this.redoStack.push(target);
    return op;
  }

  redo(): Op | undefined {
    const target = this.redoStack.pop();
    if (!target) return undefined;
    const { id: _id, author: _a, seq: _s, undoOf: _u, redoOf: _r, ...body } = target;
    const op = { ...this.stamp(body as OpBody), redoOf: target.id };
    this.applyLocal(op);
    this.undoStack.push(op);
    return op;
  }

  private stamp(body: OpBody): Op {
    this.seq += 1;
    const op = { ...body, author: this.author, seq: this.seq, id: `${this.author}:${this.seq}` } as Op;
    // レイヤー削除は、適用直前の中身を積んでおく（取り消しで戻せるように）
    if (op.kind === 'removeLayer') op.cels = captureLayerCels(this.doc, op.layer.id);
    if (op.kind === 'removeFrame') op.cels = captureFrameCels(this.doc, op.frame.id);
    return op;
  }

  private applyLocal(op: Op): void {
    this.applied.add(op.id);
    applyOp(this.doc, op);
    this.log.push(op);
    this.transport?.send(op);
    this.emit(op, 'local');
  }

  private emit(op: Op, origin: 'local' | 'remote'): void {
    for (const fn of this.listeners) fn(op, origin);
  }
}
