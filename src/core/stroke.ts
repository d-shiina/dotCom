/**
 * ストローク計算（純粋関数）。ペンの軌跡からピクセル列を作る。
 */

export type Point = [number, number];

/** ブレゼンハムの直線。両端を含む */
export function line(x0: number, y0: number, x1: number, y1: number): Point[] {
  const pts: Point[] = [];
  const dx = Math.abs(x1 - x0);
  const dy = -Math.abs(y1 - y0);
  const sx = x0 < x1 ? 1 : -1;
  const sy = y0 < y1 ? 1 : -1;
  let err = dx + dy;
  let x = x0;
  let y = y0;
  for (;;) {
    pts.push([x, y]);
    if (x === x1 && y === y1) break;
    const e2 = 2 * err;
    if (e2 >= dy) {
      err += dy;
      x += sx;
    }
    if (e2 <= dx) {
      err += dx;
      y += sy;
    }
  }
  return pts;
}

/**
 * ピクセルパーフェクト: L字の角になる1ピクセルを抜いて、線を1ドット幅にそろえる。
 * 末尾に1点ずつ足しながら呼ぶ想定で、配列をその場で書き換える。
 */
export function pushPixelPerfect(path: Point[], p: Point): void {
  const last = path[path.length - 1];
  if (last && last[0] === p[0] && last[1] === p[1]) return;
  path.push(p);
  const n = path.length;
  if (n < 3) return;
  const [a, b, c] = [path[n - 3], path[n - 2], path[n - 1]];
  const orthoAB = Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) === 1;
  const orthoBC = Math.abs(b[0] - c[0]) + Math.abs(b[1] - c[1]) === 1;
  const diagAC = Math.abs(a[0] - c[0]) === 1 && Math.abs(a[1] - c[1]) === 1;
  if (orthoAB && orthoBC && diagAC) path.splice(n - 2, 1);
}
