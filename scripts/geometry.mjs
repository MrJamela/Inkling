/**
 * The line maths: steadying a hand-drawn line, thinning it, and cutting out the part the eraser passed over.
 * A line is a flat list of coordinates: [x0, y0, x1, y1, ...]. Nothing here touches Foundry.
 */

/** Pieces shorter than this (in scene pixels) are crumbs, and go. */
const CRUMB = 1;

/** Steadying walks the line in steps this long, in screen pixels. */
const STEP = 2;

/**
 * How many steps to each side a point is averaged over: higher is smoother, but the line trails further behind the
 * mouse, because a point is only laid once all of its neighbours are known.
 */
const REACH = 11;

/** The line walked in even steps, so slow and fast stretches of the hand count the same. */
export function evenly(points, step) {
  const out = [points[0], points[1]];
  let x = points[0];
  let y = points[1];
  let need = step;
  for ( let i = 2; i < points.length; i += 2 ) {
    let gap = Math.hypot(points[i] - x, points[i + 1] - y);
    while ( gap >= need ) {
      x += (points[i] - x) * (need / gap);
      y += (points[i + 1] - y) * (need / gap);
      out.push(x, y);
      gap = Math.hypot(points[i] - x, points[i + 1] - y);
      need = step;
    }
    need -= gap;
    x = points[i];
    y = points[i + 1];
  }
  if ( (x !== out.at(-2)) || (y !== out.at(-1)) ) out.push(x, y);
  return out;
}

/**
 * The averaging weights for every reach. They are shaped so that a curve comes through at its own size: a plain average
 * would shrink it, and small handwriting would come out short.
 */
const WEIGHTS = Array.from({length: REACH + 1}, (_, r) => {
  const bell = Array.from({length: r + 1}, (_, k) => (1 - ((k / (r + 1)) ** 2)) ** 2);
  const sum = power => bell.reduce((t, w, k) => t + (w * (k ** power)), 0);
  const c = r ? sum(2) / sum(4) : 0;
  const weights = bell.map((w, k) => w * (1 - (c * k * k)));
  const total = weights.reduce((t, w, k) => t + (k ? 2 * w : w), 0);
  return weights.map(w => w / total);
});

/** Each point of an evenly walked line becomes a soft average of its neighbours; both ends stay put. */
function soften(line) {
  const n = line.length / 2;
  const out = new Array(line.length);
  for ( let i = 0; i < n; i++ ) {
    const r = Math.min(REACH, i, n - 1 - i);
    const weights = WEIGHTS[r];
    let x = weights[0] * line[2 * i];
    let y = weights[0] * line[(2 * i) + 1];
    for ( let k = 1; k <= r; k++ ) {
      x += weights[k] * (line[2 * (i - k)] + line[2 * (i + k)]);
      y += weights[k] * (line[(2 * (i - k)) + 1] + line[(2 * (i + k)) + 1]);
    }
    out[2 * i] = x;
    out[(2 * i) + 1] = y;
  }
  return out;
}

const tenth = v => Math.round(v * 10) / 10;

/**
 * Take the hand's small shakes out of a line. Both ends stay exactly where they were drawn.
 * @param {number[]} points
 * @param {number} pixel   One screen pixel, in scene units, when the line was drawn: the shake is the hand's, so it is
 *                         measured on the screen, not on the map
 * @returns {{line: number[], laid: number}}   The line, and how many of its numbers can never change however the line
 *                         goes on. While drawing, only those are shown, so what is on the map stays where it landed.
 */
export function steady(points, pixel = 1) {
  const walked = evenly(points, STEP * pixel);
  const soft = soften(walked);
  const last = (walked.length / 2) - 1;
  // The last point is the odd bit left over after the even steps, so nothing may lean on it yet
  const settled = Math.max(0, Math.min(Math.floor((last - 1) / 2), REACH), last - 1 - REACH);
  const line = [];
  let laid = 0;
  for ( let i = 0; i <= last; i += 2 ) {
    line.push(tenth(soft[2 * i]), tenth(soft[(2 * i) + 1]));
    if ( i <= settled ) laid = line.length;
  }
  if ( last % 2 ) line.push(tenth(soft.at(-2)), tenth(soft.at(-1)));
  return {line, laid};
}

/** Drop the points that don't change the line's shape by more than the tolerance (Douglas-Peucker). */
export function simplify(points, tolerance = 0.25) {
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

/* -------------------------------------------- */

/** A dot is saved as a line this long, in scene units. */
export const DOT = 1.2;
