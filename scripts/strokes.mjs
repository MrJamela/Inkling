/**
 * The brushes: what each one is made of, and where it touches the map along a stroke. Nothing here touches Foundry.
 *
 * Everything is worked out from the start of the stroke forward, never from its end, so paint that is down stays as it
 * is while the stroke goes on. Only the last stretch, laid when the hand lifts, knows that it is the end.
 */
import {DOT, evenly, length, swell} from "./geometry.mjs";

/**
 * wide: its width, against the paintbrush's usual one
 * step: how far apart it is pressed down, in its own widths
 * flow: how much paint each press leaves; opacity: how thick the whole stroke can get
 * paper, grain: which paper shows through, and how much
 * rim: how much paler the middle is than the edge
 * give: how far its width follows a pen's pressure; fade: whether a light touch also leaves less paint
 */
export const BRUSHES = {
  soft: {title: "Soft Round", tip: "soft", wide: 1.15, step: 0.06, flow: 0.2, opacity: 0.95, give: 0.5, fade: true},
  ink: {title: "Ink", tip: "hard", wide: 0.6, step: 0.04, flow: 1, opacity: 1, give: 1},
  dry: {title: "Dry Brush", ribbon: true, tip: "chalk", wide: 1, step: 0.06, opacity: 1, paper: "rough", grain: 0.55,
    give: 0.5, fade: true},
  chalk: {title: "Chalk", tip: "chalk", wide: 0.85, step: 0.1, flow: 0.5, opacity: 1, paper: "rough", grain: 0.95,
    give: 0.4, fade: true},
  watercolor: {title: "Watercolor", tip: "wet", wide: 1.05, step: 0.04, flow: 1, opacity: 0.8, paper: "cloud", grain: 0.4,
    rim: 0.42, give: 0.75},
  marker: {title: "Marker", tip: "chisel", wide: 0.95, step: 0.03, flow: 1, opacity: 0.62, paper: "light", grain: 0.15,
    give: 0.4}
};

/** The first paintbrush. No longer on offer, but strokes painted with it keep their look. */
const BRISTLE = {tip: "bristle", opacity: 1};

export function brushLook(kind) {
  return kind === "bristle" ? BRISTLE : (BRUSHES[kind] ?? BRUSHES.dry);
}

/** The marker's tip is held at this slant. */
export const SLANT = -0.9;

/** How many steps ahead a brush looks to know which way it is going. */
const AHEAD = 2;
const BEHIND = 6;

/** The same scatter for the same stroke on every screen. */
export function seedOf(id) {
  let h = 2166136261;
  for ( const c of String(id) ) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return h >>> 0;
}

function chance(seed, i) {
  let h = Math.imul(seed ^ Math.imul(i + 1, 0x9E3779B1), 0x85EBCA6B);
  h = Math.imul(h ^ (h >>> 13), 0xC2B2AE35);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** The stroke in even steps: how many of them are certain, and which way it goes at each. */
function steps(line, step, going) {
  const at = evenly(line, step);
  const n = Math.max(1, (at.length / 2) - 1);
  const way = i => {
    const a = Math.max(0, i - BEHIND);
    const b = Math.min(n, i + AHEAD);
    return Math.atan2(at[(2 * b) + 1] - at[(2 * a) + 1], at[2 * b] - at[2 * a]);
  };
  return {at, way, count: going ? Math.max(0, n - AHEAD) : n};
}

export function isDot(line) {
  return (line.length <= 4) && (length(line) < DOT * 1.1);
}

/**
 * Where the brush is pressed down along a stroke.
 * @param {string} kind
 * @param {number[]} line
 * @param {object} options
 * @param {number} options.width
 * @param {number} options.seed
 * @param {number} [options.tail]    How long the stretch is that is laid as the hand lifts
 * @param {boolean} [options.going]  The stroke isn't finished yet: only what is certain
 * @returns {{x: number, y: number, size: number, angle: number, alpha: number}[]}
 */
export function presses(kind, line, {width, seed, tail = 0, going = false}) {
  if ( kind === "bristle" ) return bristlePresses(line, width);
  const look = brushLook(kind);
  const angle = i => look.tip === "chalk" ? chance(seed, i) * Math.PI * 2 : 0;
  // How much paint a press leaves. Presses pile up, so a light touch has to leave very little to stay faint
  const load = (press = 1) => {
    const flow = look.flow ?? 0.8;
    return look.fade ? Math.min(1, flow * (press < 1 ? press ** 1.4 : press)) : flow;
  };
  if ( isDot(line) ) {
    if ( going ) return [];
    const times = {soft: 8, chalk: 3}[look.tip] ?? 1;
    return Array.from({length: times}, (_, i) =>
      ({x: line[0], y: line[1], size: width * swell(line.press?.[0], look.give), angle: angle(i), alpha: load(line.press?.[0])}));
  }
  const step = Math.max(0.6, width * look.step);
  const {at, way, count} = steps(line, step, going);
  const lifts = length(line) - tail;
  const out = [];
  let thick = 0.5;
  for ( let i = 0; i < count; i++ ) {
    const along = i * step;
    const press = at.press?.[i];
    const swollen = swell(press, look.give);
    let size = width;
    if ( kind === "ink" ) {
      // A nib: thick one way, thin the other. It lands on its point, and leaves on it
      const slope = Math.abs(Math.sin(way(i) - 0.6));
      thick += ((0.25 + (0.75 * slope)) - thick) * Math.min(1, look.step * 3);
      const landing = Math.min(1, 0.15 + (along / (width * 1.3)));
      const lifting = !going && tail && (along > lifts) ? Math.max(0.08, 1 - ((along - lifts) / tail)) : 1;
      // The hand's own lift and the pen's: whichever is finer
      size *= thick * Math.min(landing * lifting, swollen, 1) * Math.max(1, swollen);
    }
    else size *= swollen;
    // Watercolor creeps out a little unevenly
    if ( kind === "watercolor" ) {
      const w = along / width;
      size *= 0.95 + (0.05 * (Math.sin((w * 1.45) + (seed % 7)) + Math.sin((w * 3.4) + 1)));
    }
    out.push({x: at[2 * i], y: at[(2 * i) + 1], size, angle: angle(i), alpha: load(press)});
  }
  return out;
}

/**
 * The dry brush is one long ribbon of bristles instead: its two edges, how far along each pair is (in widths), and how
 * wet the brush still is there.
 */
export function ribbon(line, {width, tail = 0, going = false}) {
  const step = Math.max(0.8, width * BRUSHES.dry.step);
  const {at, way, count} = steps(line, step, going);
  const lifts = length(line) - tail;
  const out = [];
  for ( let i = 0; i < count; i++ ) {
    const along = i * step;
    const w = along / width;
    const press = at.press?.[i] ?? 1;
    const half = (width / 2) * Math.min(1, 0.7 + (0.5 * w)) * swell(press, BRUSHES.dry.give);
    const a = way(i);
    const x = at[2 * i];
    const y = at[(2 * i) + 1];
    let wet = 1 - (0.5 * (1 - Math.exp(-w / 14)));
    if ( !going && tail && (along > lifts) ) wet -= 0.4 * ((along - lifts) / tail);
    // A light touch only catches the tops of the paper; leaning in presses the paint out
    wet += (press - 1) * (press < 1 ? 0.45 : 0.2);
    out.push({x, y, dx: -Math.sin(a) * half, dy: Math.cos(a) * half, along: w, wet});
  }
  return out;
}

/** Points all over a stroke, for asking whether any of its paint is left. */
export function samples(kind, line, options) {
  const {width} = options;
  const out = [];
  const across = (x, y, a, size) => {
    for ( const k of [-0.4, -0.2, 0, 0.2, 0.4] ) out.push([x - (Math.sin(a) * size * k), y + (Math.cos(a) * size * k)]);
  };
  if ( brushLook(kind).ribbon && !isDot(line) ) {
    ribbon(line, options).forEach((r, i) => {
      if ( i % 3 === 0 ) across(r.x, r.y, Math.atan2(-r.dx, r.dy), Math.hypot(r.dx, r.dy) * 2);
    });
    return out;
  }
  let last = null;
  for ( const m of presses(kind, line, options) ) {
    // Every sixth of the brush's width is close enough to look
    if ( last && (Math.hypot(m.x - last.x, m.y - last.y) < width / 6) ) continue;
    last = m;
    if ( kind === "marker" ) across(m.x, m.y, SLANT, m.size);
    else if ( kind === "bristle" ) across(m.x, m.y, m.angle, m.size);
    else {
      across(m.x, m.y, 0, m.size);
      across(m.x, m.y, Math.PI / 2, m.size);
    }
  }
  return out;
}

/* -------------------------------------------- */

/** The first paintbrush: it swells as it lands, and thins and dries over the last four widths of the whole stroke. */
function bristlePresses(line, width) {
  if ( isDot(line) ) return Array.from({length: 9}, (_, i) =>
    ({x: line[0], y: line[1], angle: i * Math.PI / 9, size: width, alpha: 0.55}));
  const dense = Math.min(80, Math.max(20, Math.round(width / 2)));
  const step = width / dense;
  const at = evenly(line, step);
  const n = Math.max(1, (at.length / 2) - 1);
  const whole = n * step;
  const lift = Math.min(4 * width, whole * 0.45);
  const look = Math.round(dense * 0.3);
  const out = [];
  for ( let i = 0; i < n; i++ ) {
    const a = Math.max(0, i - look);
    const b = Math.min(n, i + look);
    const along = i * step;
    const landing = Math.min(1, 0.35 + (0.65 * (along / width)));
    const lifting = lift ? Math.min(1, (whole - along) / lift) : 1;
    out.push({
      x: at[2 * i],
      y: at[(2 * i) + 1],
      angle: Math.atan2(at[(2 * b) + 1] - at[(2 * a) + 1], at[2 * b] - at[2 * a]),
      size: width * landing * (0.45 + (0.55 * lifting)),
      alpha: 1 - ((1 - (0.55 * (0.12 + (0.88 * lifting)))) ** (20 / dense))
    });
  }
  return out;
}
