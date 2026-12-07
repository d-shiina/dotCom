/**
 * 図形・ブラシ・シンメトリー（純粋関数）。結果は座標の配列。
 */
import { line, type Point } from './stroke';

/** ブラシの形。1〜2は四角、3以上は円 */
export function brushOffsets(size: number): Point[] {
  const s = Math.max(1, Math.round(size));
  const out: Point[] = [];
  const o = Math.floor((s - 1) / 2);
  if (s <= 2) {
    for (let y = 0; y < s; y++) for (let x = 0; x < s; x++) out.push([x - o, y - o]);
    return out;
  }
  const r = s / 2;
  const c = (s - 1) / 2;
  for (let y = 0; y < s; y++) {
    for (let x = 0; x < s; x++) {
      if ((x - c) ** 2 + (y - c) ** 2 <= r * r - 0.25) out.push([x - o, y - o]);
    }
  }
  return out;
}

export function stamp(points: Point[], size: number): Point[] {
  if (size <= 1) return points;
  const offs = brushOffsets(size);
  const seen = new Set<string>();
  const out: Point[] = [];
  for (const [x, y] of points) {
    for (const [dx, dy] of offs) {
      const k = `${x + dx},${y + dy}`;
      if (seen.has(k)) continue;
      seen.add(k);
      out.push([x + dx, y + dy]);
    }
  }
  return out;
}

export function rectPoints(x0: number, y0: number, x1: number, y1: number, filled: boolean): Point[] {
  const [l, r] = [Math.min(x0, x1), Math.max(x0, x1)];
  const [t, b] = [Math.min(y0, y1), Math.max(y0, y1)];
  const out: Point[] = [];
  for (let y = t; y <= b; y++) {
    for (let x = l; x <= r; x++) {
      if (filled || y === t || y === b || x === l || x === r) out.push([x, y]);
    }
  }
  return out;
}

/** 外接矩形に収まる楕円。ドット絵で崩れにくいよう、各行の左右端を求めて輪郭をつなぐ */
export function ellipsePoints(x0: number, y0: number, x1: number, y1: number, filled: boolean): Point[] {
  const [l, r] = [Math.min(x0, x1), Math.max(x0, x1)];
  const [t, b] = [Math.min(y0, y1), Math.max(y0, y1)];
  const w = r - l + 1;
  const h = b - t + 1;
  if (w <= 2 || h <= 2) return rectPoints(l, t, r, b, true);
  const cx = (l + r) / 2;
  const cy = (t + b) / 2;
  const rx = w / 2;
  const ry = h / 2;
  // 各行の横幅（中心から左右へ何ピクセルか）
  const spans: [number, number][] = [];
  for (let y = t; y <= b; y++) {
    const dy = (y + 0.5 - (cy + 0.5)) / ry;
    const k = Math.max(0, 1 - dy * dy);
    const half = rx * Math.sqrt(k);
    const xl = Math.round(cx + 0.5 - half);
    const xr = Math.round(cx + 0.5 + half) - 1;
    spans.push([Math.max(l, xl), Math.min(r, Math.max(xl, xr))]);
  }
  const set = new Set<string>();
  const out: Point[] = [];
  const add = (x: number, y: number) => {
    const key = `${x},${y}`;
    if (!set.has(key)) {
      set.add(key);
      out.push([x, y]);
    }
  };
  spans.forEach(([a, z], i) => {
    const y = t + i;
    if (filled) {
      for (let x = a; x <= z; x++) add(x, y);
      return;
    }
    add(a, y);
    add(z, y);
    // 隣の行とのすき間を横線で埋めて輪郭をつなげる
    for (const j of [i - 1, i + 1]) {
      const n = spans[j];
      if (!n) {
        for (let x = a; x <= z; x++) add(x, y);
        continue;
      }
      for (let x = a; x < n[0]; x++) add(x, y);
      for (let x = n[1] + 1; x <= z; x++) add(x, y);
    }
  });
  return out;
}

export interface Symmetry {
  x: boolean;
  y: boolean;
}

/** 左右・上下の対称をかける。軸はキャンバス中央 */
export function mirror(points: Point[], w: number, h: number, sym: Symmetry): Point[] {
  if (!sym.x && !sym.y) return points;
  const out: Point[] = [...points];
  for (const [x, y] of points) {
    if (sym.x) out.push([w - 1 - x, y]);
    if (sym.y) out.push([x, h - 1 - y]);
    if (sym.x && sym.y) out.push([w - 1 - x, h - 1 - y]);
  }
  return out;
}

export function linePoints(x0: number, y0: number, x1: number, y1: number): Point[] {
  return line(x0, y0, x1, y1);
}

/** 4方向の塗りつぶし。contiguous=false なら同じ色を全部 */
export function floodFill(cel: Uint8Array, w: number, h: number, x: number, y: number, contiguous = true): number[] {
  const target = cel[y * w + x];
  const out: number[] = [];
  if (!contiguous) {
    for (let i = 0; i < cel.length; i++) if (cel[i] === target) out.push(i);
    return out;
  }
  const seen = new Uint8Array(w * h);
  const stack = [y * w + x];
  while (stack.length) {
    const i = stack.pop()!;
    if (seen[i] || cel[i] !== target) continue;
    seen[i] = 1;
    out.push(i);
    const px = i % w;
    const py = (i - px) / w;
    if (px > 0) stack.push(i - 1);
    if (px < w - 1) stack.push(i + 1);
    if (py > 0) stack.push(i - w);
    if (py < h - 1) stack.push(i + w);
  }
  return out;
}
