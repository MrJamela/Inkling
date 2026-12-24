import {ID, SEND_EVERY, mayDraw, mouse, overlay, paint, paintPressed, positions, seeThrough, send, toScene} from "./common.mjs";
import {Paint} from "./brush.mjs";
import {inkBrush, inkColor, inkOpacity, inkThickness} from "./color.mjs";
import {DOT, box, length, simplify, start, steady} from "./geometry.mjs";
import {BRUSHES, brushLook} from "./strokes.mjs";

/** How far the mouse moves before the next point is taken, in screen pixels. */
const SPACING = 2;

/** A dot is at least this heavy, however quick the tap: the dot on an i has to show. */
const TAP = 0.7;

/** Lines being drawn right now, by anyone, that aren't saved yet: id → {id, graphics, points, user, ...} */
const wet = new Map();

/** The same thickness against the grid on every map. Usually the pen is a tenth of a square, and a brush about four tenths. */
function thickness(brush) {
  const usual = brush ? 0.4 * brushLook(brush).wide : 0.1;
  return Math.max(2, Math.round(canvas.dimensions.size * usual * inkThickness()));
}

/**
 * Show a line in progress: only the part that can't change any more, a little behind the mouse. The last stretch
 * follows when the line is done.
 */
function show(line, done = false) {
  if ( line.points.length < 4 ) return;
  if ( !line.graphics || line.graphics.destroyed ) {
    line.graphics = overlay().addChild(line.brush ? new Paint(line) : new PIXI.Graphics());
    if ( line.brush ) line.graphics.alpha = line.opacity;
    else seeThrough(line.graphics, line.opacity);
  }
  const {line: whole, laid} = steady(line.points, line.pixel);
  const shown = start(whole, laid);
  if ( line.brush ) {
    if ( done ) line.graphics.stroke(whole, {width: line.width, tail: length(whole) - length(shown)});
    else line.graphics.stroke(shown, {width: line.width, going: true});
  }
  else if ( done || (laid >= 4) ) {
    const now = done ? whole : shown;
    // What is down with pressure stays down, and only the new length is added
    if ( now.press && line.reached ) paintPressed(line.graphics, now, line, line.reached);
    else paint(line.graphics, [now], line);
    if ( now.press ) line.reached = (now.length / 2) - 1;
  }
}

/** The saved line is on the map (or the line was abandoned): take the wet one away. */
export function dry(id) {
  const line = wet.get(id);
  if ( !line ) return;
  clearTimeout(line.timer);
  if ( line.graphics && !line.graphics.destroyed ) line.graphics.destroy();
  wet.delete(id);
}

export function dryAll(userId) {
  for ( const [id, line] of wet ) if ( !userId || (line.user === userId) ) dry(id);
}

/* -------------------------------------------- */

/** One stroke of the pen (or a brush), from the key going down to the key coming up. */
export class Pen {
  /** Which brush, if it isn't the pen. */
  static get brush() {
    return null;
  }

  static start(options) {
    return mayDraw() ? new this(options) : null;
  }

  static radius() {
    return thickness(this.brush) / 2;
  }

  /** @param {boolean} [click]   Drawn with the mouse button: a click without a move leaves a dot */
  constructor({click = false} = {}) {
    this.click = click;
    this.scene = canvas.scene;
    this.level = canvas.level?.id ?? null;
    this.sort = Math.max(canvas.drawings.getMaxSort() + 1, 0);
    this.id = foundry.utils.randomID();
    const {brush} = this.constructor;
    this.line = {id: this.id, user: game.user.id, points: [], brush, width: thickness(brush), color: inkColor(),
      opacity: inkOpacity(), pixel: 1 / canvas.stage.scale.x};
    this.sent = 0;
    wet.set(this.id, this.line);
    if ( mouse.overMap ) this.#add({...toScene(mouse.x, mouse.y), press: mouse.press});
  }

  #add({x, y, press}) {
    const {points} = this.line;
    // The first touch of a pen that feels pressure: anything before it was ordinary
    if ( press !== null ) points.press ??= new Array(points.length / 2).fill(1);
    if ( points.length ) {
      const gap = Math.hypot(x - points.at(-2), y - points.at(-1)) * canvas.stage.scale.x;
      if ( gap < SPACING ) {
        // Pressing down before setting off, or a tap: the hardest counts
        if ( points.press && (points.length === 2) ) points.press[0] = Math.max(points.press[0], press ?? 1);
        return;
      }
    }
    points.push(Math.round(x * 10) / 10, Math.round(y * 10) / 10);
    points.press?.push(press ?? 1);
  }

  move(event) {
    if ( !this.line.points.length && !mouse.overMap ) return;
    for ( const p of positions(event) ) this.#add(p);
    show(this.line);
    this.timer ??= setTimeout(() => this.#send(), SEND_EVERY);
  }

  #send(end=false) {
    clearTimeout(this.timer);
    this.timer = null;
    const {points, brush, width, color, opacity, pixel} = this.line;
    // A lone first point may still be pressed harder
    if ( !end && (points.length < 4) ) return;
    send("draw", {scene: this.scene.id, level: this.level, id: this.id, brush, width, color, opacity, pixel, from: this.sent,
      points: points.slice(this.sent), press: points.press?.slice(this.sent / 2) ?? null, end});
    this.sent = points.length;
  }

  /** It was a palm, not a pen: take the line away, on everyone's screen. */
  abandon() {
    clearTimeout(this.timer);
    dry(this.id);
    send("drop", {scene: this.scene.id, id: this.id});
  }

  async end() {
    const p = this.line.points;
    if ( this.click && (p.length === 2) ) {
      p.push(p[0] + DOT, p[1]);
      if ( p.press ) p.press = [0, 1].fill(Math.max(TAP, p.press[0]));
    }
    show(this.line, true);
    this.#send(true);
    const {points, brush, width, color, opacity, pixel} = this.line;
    if ( points.length < 4 ) return dry(this.id);
    const {line: whole, laid} = steady(points, pixel);
    // Paint is saved point for point, so that it comes back exactly as it was laid
    const line = brush ? whole : simplify(whole, 0.25 * Math.min(1, pixel), width);
    if ( (line.length < 4) || (length(line) < 1) ) return dry(this.id);
    const place = placed(line);
    const painted = brush ? {brush, rubs: [], from: [place.x, place.y],
      tail: Math.round((length(whole) - length(whole.slice(0, laid))) * 1000) / 1000} : {};
    const data = {
      ...place,
      author: game.user.id,
      strokeWidth: width, strokeColor: color, strokeAlpha: opacity,
      fillType: CONST.DRAWING_FILL_TYPES.NONE,
      bezierFactor: 0,
      interface: true,
      levels: this.level ? [this.level] : [],
      sort: this.sort,
      // Starting with no rubs, rather than nothing, gives Foundry's undo something to go back to
      flags: {[ID]: {line: this.id, ...painted, ...(line.press ? {press: line.press} : {})}}
    };
    try {
      const [saved] = await this.scene.createEmbeddedDocuments("Drawing", [data]);
      if ( !saved ) dry(this.id);
    } catch(error) {
      dry(this.id);
      ui.notifications.error("Inkling: that line couldn't be saved.");
      console.error(error);
    }
  }
}

/** The same hand, with whichever paintbrush is chosen. */
export class Brush extends Pen {
  static get brush() {
    return inkBrush();
  }
}

/** Where a line sits, in the form Foundry stores: its corner, its size, and its points measured from that corner. */
export function placed(line) {
  const b = box(line);
  return {
    x: b.left,
    y: b.top,
    rotation: 0,
    shape: {
      type: "p",
      width: Math.max(1, Math.ceil(b.right - b.left)),
      height: Math.max(1, Math.ceil(b.bottom - b.top)),
      points: line.map((v, i) => Math.round((v - (i % 2 ? b.top : b.left)) * 10) / 10)
    }
  };
}

/* -------------------------------------------- */

/** Someone else is drawing. */
export function onDraw({user, scene, level, id, brush, width, color, opacity, pixel, from, points, press, end}) {
  if ( scene !== canvas.scene?.id ) return;
  if ( level && (level !== canvas.level?.id) ) return;
  if ( !Array.isArray(points) || !points.every(Number.isFinite) ) return;
  let line = wet.get(id);
  if ( !line ) {
    // Arrived halfway through someone's stroke, or after it was saved: wait for the saved line instead
    if ( from !== 0 ) return;
    line = {id, user, points: [], brush: brush ? (Object.hasOwn(BRUSHES, brush) ? brush : "dry") : null, width: Number(width) || 8, color,
      opacity: Math.clamp(Number(opacity) || 1, 0, 1), pixel: Number(pixel) || 1};
    wet.set(id, line);
  }
  const had = line.points.length / 2;
  line.points.push(...points);
  if ( Array.isArray(press) && (press.length === points.length / 2) && press.every(Number.isFinite) ) {
    line.points.press ??= new Array(had).fill(1);
    line.points.press.push(...press);
  }
  show(line, !!end);
  if ( end ) line.timer = setTimeout(() => dry(id), 5000);
}
