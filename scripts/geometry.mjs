/**
 * The line maths: rounding off a hand-drawn line, thinning it, and cutting out the part the eraser passed over.
 * A line is a flat list of coordinates: [x0, y0, x1, y1, ...]. Nothing here touches Foundry.
 */

/** Pieces shorter than this (in scene pixels) are crumbs, and go. */
const CRUMB = 1;

/** Round off the corners between the mouse's samples: a curve through the midpoints, keeping both ends in place. */
export function smooth(points, steps = 4) {
  const n = points.length / 2;
  if ( n < 3 ) return points.slice();
  const out = [points[0], points[1]];
  let sx = points[0];
  let sy = points[1];
  for ( let i = 1; i < n - 1; i++ ) {
    const cx = points[2 * i];
    const cy = points[(2 * i) + 1];
    const last = i === n - 2;
    const ex = last ? points[2 * (n - 1)] : (cx + points[2 * (i + 1)]) / 2;
    const ey = last ? points[(2 * (n - 1)) + 1] : (cy + points[(2 * (i + 1)) + 1]) / 2;
    for ( let s = 1; s <= steps; s++ ) {
      const t = s / steps;
      const u = 1 - t;
      out.push((u * u * sx) + (2 * u * t * cx) + (t * t * ex), (u * u * sy) + (2 * u * t * cy) + (t * t * ey));
    }
    sx = ex;
    sy = ey;
  }
  return out;
}

/** Drop the points that don't change the line's shape by more than the tolerance (Douglas-Peucker). */
export function simplify(points, tolerance = 0.35) {
  const n = points.length / 2;
  if ( n < 3 ) return points.slice();
  const keep = new Uint8Array(n);
  keep[0] = keep[n - 1] = 1;
  const stack = [[0, n - 1]];
  while ( stack.length ) {
    const [a, b] = stack.pop();
    let worst = tolerance * tolerance;
    let at = -1;
    for ( let i = a + 1; i < b; i++ ) {
      const d = distanceSquared(points[2 * i], points[(2 * i) + 1],
        points[2 * a], points[(2 * a) + 1], points[2 * b], points[(2 * b) + 1]);
      if ( d > worst ) {
        worst = d;
        at = i;
      }
    }
    if ( at < 0 ) continue;
    keep[at] = 1;
    stack.push([a, at], [at, b]);
  }
  const out = [];
  for ( let i = 0; i < n; i++ ) if ( keep[i] ) out.push(points[2 * i], points[(2 * i) + 1]);
  return out;
}

/** The squared distance from a point to a segment. */
function distanceSquared(px, py, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const l = (dx * dx) + (dy * dy);
  const t = l ? Math.min(1, Math.max(0, (((px - ax) * dx) + ((py - ay) * dy)) / l)) : 0;
  return ((px - ax - (t * dx)) ** 2) + ((py - ay - (t * dy)) ** 2);
}

/** The length of a line. */
export function length(points) {
  let sum = 0;
  for ( let i = 2; i < points.length; i += 2 ) {
    sum += Math.hypot(points[i] - points[i - 2], points[i + 1] - points[i - 1]);
  }
  return sum;
}

/** The box around a line. */
export function box(points) {
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  for ( let i = 0; i < points.length; i += 2 ) {
    left = Math.min(left, points[i]);
    right = Math.max(right, points[i]);
    top = Math.min(top, points[i + 1]);
    bottom = Math.max(bottom, points[i + 1]);
  }
  return {left, top, right, bottom};
}

/**
 * The stretch of segment P-Q (0 at P, 1 at Q) that lies under a round eraser moved from A to B, or null.
 * The swept shape is convex, so there is only ever one stretch: from the first way in to the last way out.
 */
function covered(px, py, qx, qy, ax, ay, bx, by, r) {
  let t0 = Infinity;
  let t1 = -Infinity;
  const dx = qx - px;
  const dy = qy - py;
  const dd = (dx * dx) + (dy * dy);
  if ( !dd ) return null;
  const circle = (cx, cy) => {
    const fx = px - cx;
    const fy = py - cy;
    const half = (fx * dx) + (fy * dy);
    const disc = (half * half) - (dd * ((fx * fx) + (fy * fy) - (r * r)));
    if ( disc <= 0 ) return;
    const root = Math.sqrt(disc);
    t0 = Math.min(t0, (-half - root) / dd);
    t1 = Math.max(t1, (-half + root) / dd);
  };
  circle(ax, ay);
  const len = Math.hypot(bx - ax, by - ay);
  if ( len > 0 ) {
    circle(bx, by);
    // The straight band between the two circles, measured along (u) and across (v) the eraser's path
    const ux = (bx - ax) / len;
    const uy = (by - ay) / len;
    const pu = ((px - ax) * ux) + ((py - ay) * uy);
    const pv = ((py - ay) * ux) - ((px - ax) * uy);
    const du = (dx * ux) + (dy * uy);
    const dv = (dy * ux) - (dx * uy);
    let lo = -Infinity;
    let hi = Infinity;
    for ( const [p, d, min, max] of [[pu, du, 0, len], [pv, dv, -r, r]] ) {
      if ( Math.abs(d) < 1e-9 ) {
        if ( (p <= min) || (p >= max) ) {
          lo = Infinity;
          break;
        }
        continue;
      }
      const a = (min - p) / d;
      const b = (max - p) / d;
      lo = Math.max(lo, Math.min(a, b));
      hi = Math.min(hi, Math.max(a, b));
    }
    if ( lo < hi ) {
      t0 = Math.min(t0, lo);
      t1 = Math.max(t1, hi);
    }
  }
  t0 = Math.max(t0, 0);
  t1 = Math.min(t1, 1);
  return (t1 - t0) > 1e-9 ? [t0, t1] : null;
}

/**
 * Rub a round eraser, moved from A to B, over some lines.
 * @param {number[][]} lines
 * @param {{ax: number, ay: number, bx: number, by: number, r: number}} rub
 * @returns {number[][]|null}   What is left (perhaps nothing), or null if the eraser touched none of them
 */
export function cut(lines, {ax, ay, bx, by, r}) {
  const left = Math.min(ax, bx) - r;
  const right = Math.max(ax, bx) + r;
  const top = Math.min(ay, by) - r;
  const bottom = Math.max(ay, by) + r;
  let touched = false;
  const out = [];
  for ( const line of lines ) {
    const b = box(line);
    if ( (b.right < left) || (b.left > right) || (b.bottom < top) || (b.top > bottom) ) {
      out.push(line);
      continue;
    }
    const pieces = [];
    let piece = [line[0], line[1]];
    let hit = false;
    const finish = () => {
      if ( (piece.length >= 4) && (length(piece) >= CRUMB) ) pieces.push(piece);
      piece = [];
    };
    for ( let i = 2; i < line.length; i += 2 ) {
      const px = line[i - 2];
      const py = line[i - 1];
      const qx = line[i];
      const qy = line[i + 1];
      const stretch = covered(px, py, qx, qy, ax, ay, bx, by, r);
      if ( !stretch ) {
        piece.push(qx, qy);
        continue;
      }
      hit = true;
      const [t0, t1] = stretch;
      if ( t0 > 0 ) piece.push(px + (t0 * (qx - px)), py + (t0 * (qy - py)));
      finish();
      // Under the eraser at Q: the next piece starts where the line comes out again
      piece = t1 < 1 ? [px + (t1 * (qx - px)), py + (t1 * (qy - py)), qx, qy] : [qx, qy];
    }
    if ( !hit ) {
      out.push(line);
      continue;
    }
    finish();
    touched = true;
    out.push(...pieces);
  }
  return touched ? out : null;
}
