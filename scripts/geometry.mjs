/**
 * The line maths: steadying a hand-drawn line, thinning it, and cutting out the part the eraser passed over.
 * A line is a flat list of coordinates: [x0, y0, x1, y1, ...]. Nothing here touches Foundry.
 */

/** Pieces shorter than this (in scene pixels) are crumbs, and go. */
const CRUMB = 1;

/** Steadying walks the line in steps this long, in screen pixels. */
const STEP = 2;

/** How far a shake is spread out, in screen pixels: higher is smoother, but small handwriting starts to round off. */
const SOFTNESS = 7;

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

/** Each point of an evenly walked line becomes a soft average of its neighbours; both ends stay put. */
function soften(line) {
  const n = line.length / 2;
  const reach = Math.ceil((SOFTNESS * 2.5) / STEP);
  const weights = Array.from({length: reach + 1}, (_, k) => Math.exp(-((k * STEP) ** 2) / (2 * (SOFTNESS ** 2))));
  const out = new Array(line.length);
  for ( let i = 0; i < n; i++ ) {
    const r = Math.min(reach, i, n - 1 - i);
    let sx = line[2 * i];
    let sy = line[(2 * i) + 1];
    let sum = 1;
    for ( let k = 1; k <= r; k++ ) {
      const w = weights[k];
      sx += w * (line[2 * (i - k)] + line[2 * (i + k)]);
      sy += w * (line[(2 * (i - k)) + 1] + line[(2 * (i + k)) + 1]);
      sum += 2 * w;
    }
    out[2 * i] = sx / sum;
    out[(2 * i) + 1] = sy / sum;
  }
  return out;
}

/**
 * Take the hand's small shakes out of a line. Both ends stay exactly where they were drawn.
 * Softening alone also shrinks curves, so small handwriting comes out short: what it took away is softened too and put
 * back, which returns the curves and leaves the shakes out.
 * @param {number[]} points
 * @param {number} pixel   One screen pixel, in scene units, when the line was drawn: the shake is the hand's, so it is
 *                         measured on the screen, not on the map
 */
export function steady(points, pixel = 1) {
  if ( points.length < 6 ) return points.slice();
  const line = evenly(points, STEP * pixel);
  const soft = soften(line);
  const lost = soften(line.map((v, i) => v - soft[i]));
  return soft.map((v, i) => v + lost[i]);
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

/** How many brush stamps fit in the brush's own width: more for a wide brush, or its bristles show as dots. */
const STAMPS = 20;
const MOST_STAMPS = 80;

/** The brush starts to lift this many brush widths before the end of the stroke. */
const LIFT = 4;

/**
 * Where the brush's picture is stamped along a stroke. It lands narrow, swells to its full width, and lifts off at the
 * end: narrower, and drier.
 * @param {number[]} line
 * @param {number} width
 * @param {number} [pixel]   While drawing: one screen pixel in scene units
 * @returns {{stamps: {x: number, y: number, size: number, angle: number, alpha: number}[], sure: number}}
 *   `sure` is how many stamps can no longer change however the stroke goes on
 */
export function brushStamps(line, width, pixel = 1) {
  // A click: the brush pressed down and turned on the spot, for a round dab
  if ( (line.length === 4) && (length(line) < DOT * 1.1) ) {
    const stamps = Array.from({length: 9}, (_, i) => ({x: line[0], y: line[1], angle: i * Math.PI / 9, size: width, alpha: 0.55}));
    return {stamps, sure: 0};
  }
  const dense = Math.min(MOST_STAMPS, Math.max(STAMPS, Math.round(width / 2)));
  const step = width / dense;
  const at = evenly(line, step);
  // The last point is the odd bit left over after the even steps
  const n = Math.max(1, (at.length / 2) - 1);
  const whole = n * step;
  const lift = Math.min(LIFT * width, whole * 0.45);
  const look = Math.round(dense * 0.3);
  const stamps = [];
  for ( let i = 0; i < n; i++ ) {
    const a = Math.max(0, i - look);
    const b = Math.min(n, i + look);
    const along = i * step;
    const landing = Math.min(1, 0.35 + (0.65 * (along / width)));
    const lifting = lift ? Math.min(1, (whole - along) / lift) : 1;
    stamps.push({
      x: at[2 * i],
      y: at[(2 * i) + 1],
      angle: Math.atan2(at[(2 * b) + 1] - at[(2 * a) + 1], at[2 * b] - at[2 * a]),
      size: width * landing * (0.45 + (0.55 * lifting)),
      // Closer stamps are each fainter, so the paint builds up just as thick
      alpha: 1 - ((1 - (0.55 * (0.12 + (0.88 * lifting)))) ** (STAMPS / dense))
    });
  }
  // The steadying still moves the last stretch, twice its reach back from the mouse
  const unsettled = Math.max(LIFT * width, SOFTNESS * 5 * pixel) + (look * step) + (2 * STEP * pixel);
  return {stamps, sure: Math.max(0, Math.min(n, Math.floor((whole - unsettled) / step)))};
}
