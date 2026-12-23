import {ID, SEND_EVERY, mayDraw, mouse, overlay, paint, positions, send, toScene} from "./common.mjs";
import {WetPaint} from "./brush.mjs";
import {inkColor, inkThickness} from "./color.mjs";
import {DOT, box, length, simplify, steady} from "./geometry.mjs";

/** How far the mouse moves before the next point is taken, in screen pixels. */
const SPACING = 2;

/** Lines being drawn right now, by anyone, that aren't saved yet: id → {graphics, points, user, ...} */
const wet = new Map();

/** The same thickness against the grid on every map. Usually the pen is a tenth of a square, the brush four tenths. */
function thickness(brush) {
  return Math.max(2, Math.round(canvas.dimensions.size * (brush ? 0.4 : 0.1) * inkThickness()));
}

function show(line) {
  if ( line.points.length < 4 ) return;
  if ( !line.graphics || line.graphics.destroyed ) {
    line.graphics = overlay().addChild(line.brush ? new WetPaint() : new PIXI.Graphics());
  }
  const steadied = steady(line.points, line.pixel);
  if ( line.brush ) line.graphics.show(steadied, line);
  else paint(line.graphics, [steadied], line);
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

/** One stroke of the pen (or the brush), from the key going down to the key coming up. */
export class Pen {
  static brush = false;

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
    this.line = {user: game.user.id, points: [], brush, width: thickness(brush), color: inkColor(),
      pixel: 1 / canvas.stage.scale.x};
    this.sent = 0;
    wet.set(this.id, this.line);
    if ( mouse.overMap ) this.#add(toScene(mouse.x, mouse.y));
  }

  #add({x, y}) {
    const {points} = this.line;
    if ( points.length ) {
      const gap = Math.hypot(x - points.at(-2), y - points.at(-1)) * canvas.stage.scale.x;
      if ( gap < SPACING ) return;
    }
    points.push(Math.round(x * 10) / 10, Math.round(y * 10) / 10);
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
    const {points, brush, width, color, pixel} = this.line;
    send("draw", {scene: this.scene.id, level: this.level, id: this.id, brush, width, color, pixel, from: this.sent,
      points: points.slice(this.sent), end});
    this.sent = points.length;
  }

  async end() {
    const p = this.line.points;
    if ( this.click && (p.length === 2) ) {
      p.push(p[0] + DOT, p[1]);
      show(this.line);
    }
    this.#send(true);
    const {points, brush, width, color, pixel} = this.line;
    const line = simplify(steady(points, pixel), 0.25 * Math.min(1, pixel)).map(v => Math.round(v * 10) / 10);
    if ( (line.length < 4) || (length(line) < 1) ) return dry(this.id);
    const data = {
      ...placed(line),
      author: game.user.id,
      strokeWidth: width, strokeColor: color, strokeAlpha: 1,
      fillType: CONST.DRAWING_FILL_TYPES.NONE,
      bezierFactor: 0,
      interface: true,
      levels: this.level ? [this.level] : [],
      sort: this.sort,
      // Starting with no rubs, rather than nothing, gives Foundry's undo something to go back to
      flags: {[ID]: {line: this.id, ...(brush ? {brush: "bristle", rubs: []} : {})}}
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

/** The same hand, with the image paintbrush. */
export class Brush extends Pen {
  static brush = true;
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
export function onDraw({user, scene, level, id, brush, width, color, pixel, from, points, end}) {
  if ( scene !== canvas.scene?.id ) return;
  if ( level && (level !== canvas.level?.id) ) return;
  if ( !Array.isArray(points) || !points.every(Number.isFinite) ) return;
  let line = wet.get(id);
  if ( !line ) {
    // Arrived halfway through someone's stroke, or after it was saved: wait for the saved line instead
    if ( from !== 0 ) return;
    line = {user, points: [], brush: !!brush, width: Number(width) || 8, color, pixel: Number(pixel) || 1};
    wet.set(id, line);
  }
  line.points.push(...points);
  show(line);
  if ( end ) line.timer = setTimeout(() => dry(id), 5000);
}
