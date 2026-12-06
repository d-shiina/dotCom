/**
 * パレット診断。似すぎた色のペアと、使われていない色を見つける。
 */
import type { Doc, Rgb } from '../core/types';
import { deltaE } from './oklab';

export type Issue =
  | { kind: 'nearDuplicate'; slots: [number, number]; distance: number }
  | { kind: 'unused'; slot: number };

/** 似すぎ判定のしきい値（ΔE_ok） */
export const NEAR_DUPLICATE = 0.035;

export function findNearDuplicates(palette: Rgb[], threshold = NEAR_DUPLICATE): Issue[] {
  const issues: Issue[] = [];
  for (let i = 0; i < palette.length; i++) {
    for (let j = i + 1; j < palette.length; j++) {
      const d = deltaE(palette[i], palette[j]);
      if (d < threshold) issues.push({ kind: 'nearDuplicate', slots: [i, j], distance: d });
    }
  }
  return issues.sort((a, b) => (a.kind === 'nearDuplicate' && b.kind === 'nearDuplicate' ? a.distance - b.distance : 0));
}

export function findUnused(doc: Doc): Issue[] {
  const used = new Set<number>();
  for (const cel of doc.cels.values()) for (const v of cel) used.add(v);
  const issues: Issue[] = [];
  for (let i = 0; i < doc.palette.length; i++) if (!used.has(i + 1)) issues.push({ kind: 'unused', slot: i });
  return issues;
}

export function diagnose(doc: Doc): Issue[] {
  return [...findNearDuplicates(doc.palette), ...findUnused(doc)];
}
