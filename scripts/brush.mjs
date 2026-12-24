/**
 * The image paintbrushes: pictures pressed along a stroke, into real pixels.
 * What is saved is the stroke and where it was rubbed; every screen paints the same picture from that.
 */
import {ID, ownPoints} from "./common.mjs";
import {length} from "./geometry.mjs";
import {SLANT, brushLook, isDot, presses, ribbon, samples, seedOf} from "./strokes.mjs";
import {paperOf, streaksOf, tip} from "./tips.mjs";

/** Paint is kept in square tiles, only where there is some, so a long thin stroke doesn't need a map-sized picture. */
const TILE = 256;

/** Paint pictures on screen, in pixels: past the budget, new strokes are painted at a plainer sharpness. */
const BUDGET = 60e6;
let used = 0;

/** A sheet of paper covers this many grid squares before it repeats, and the watercolor's clouds this many. */
const PAPER = {rough: 3, light: 3, cloud: 8};

/** The bristles' streaks run this many brush widths before they repeat. */
const RUN = 14;

/** A reusable row of little pictures, so painting doesn't make thousands of new ones. */
const row = new PIXI.Container();
const nothing = new PIXI.Container();
const spare = [];

/* -------------------------------------------- */
/*  How a tile is shown                         */
/* -------------------------------------------- */

/*
 * A tile only holds how much paint is where. Color, thickness, paper and the paler middle come in as it is shown, so
 * they are the same all over the stroke however often it crosses itself.
 */
const TILE_VERTEX = `precision highp float;
attribute vec2 aVertexPosition;
uniform mat3 projectionMatrix;
uniform mat3 translationMatrix;
uniform vec3 uSheet;
varying vec2 vTile;
varying vec2 vPaper;
void main() {
  vTile = aVertexPosition / ${TILE}.0;
  vPaper = uSheet.xy + (aVertexPosition * uSheet.z);
  gl_Position = vec4((projectionMatrix * translationMatrix * vec3(aVertexPosition, 1.0)).xy, 0.0, 1.0);
}`;

const TILE_FRAGMENT = `precision highp float;
varying vec2 vTile;
varying vec2 vPaper;
uniform sampler2D uPaint;
uniform sampler2D uMiddle;
uniform sampler2D uPaper;
uniform vec3 uColor;
uniform float uRim;
uniform float uGrain;
uniform float uOpacity;
uniform float uAlpha;
void main() {
  float a = texture2D(uPaint, vTile).a;
  a *= 1.0 - (uRim * texture2D(uMiddle, vTile).a);
  a *= 1.0 - (uGrain * texture2D(uPaper, vPaper).a);
  a *= uOpacity * uAlpha;
  gl_FragColor = vec4(uColor * a, a);
}`;

const RIBBON_VERTEX = `precision highp float;
attribute vec2 aVertexPosition;
attribute vec2 aStreak;
attribute float aWet;
uniform mat3 projectionMatrix;
uniform mat3 translationMatrix;
varying vec2 vStreak;
varying float vWet;
void main() {
  vStreak = aStreak;
  vWet = aWet;
  gl_Position = vec4((projectionMatrix * translationMatrix * vec3(aVertexPosition, 1.0)).xy, 0.0, 1.0);
}`;

const RIBBON_FRAGMENT = `precision highp float;
varying vec2 vStreak;
varying float vWet;
uniform sampler2D uStreaks;
void main() {
  float load = texture2D(uStreaks, vStreak).a * 2.0;
  gl_FragColor = vec4(clamp((load - (1.0 - vWet) - 0.28) * 2.2, 0.0, 1.0));
}`;

let square = null;

function tileMesh(uniforms) {
  square ??= new PIXI.Geometry()
    .addAttribute("aVertexPosition", [0, 0, TILE, 0, TILE, TILE, 0, TILE], 2)
    .addIndex([0, 1, 2, 0, 2, 3]);
  const shader = PIXI.Shader.from(TILE_VERTEX, TILE_FRAGMENT, {...uniforms, uAlpha: 1});
  // PIXI hands over how see-through the drawing is just before it is shown
  shader.update = () => shader.uniforms.uAlpha = shader.alpha ?? 1;
  return new PIXI.Mesh(square, shader);
}

/* -------------------------------------------- */

/** One stroke's paint. */
export class Paint extends PIXI.Container {
  #tiles = new Map();
  #sharpness = null;
  #look;
  #rgb;
  #seed;
  #paper;
  #streaks = null;

  /**
   * @param {object} options
   * @param {string} options.brush
   * @param {string} options.color
   * @param {string} options.id       The stroke's own id: the same scatter on every screen
   * @param {number[]} options.from   Where this paint's corner is on the paper
   */
  constructor({brush, color, id, from = [0, 0], grid = canvas.dimensions.size}) {
    super();
    this.brush = brush;
    this.#look = brushLook(brush);
    this.#rgb = Array.from(PIXI.Color.shared.setValue(color).toRgbArray());
    this.#seed = seedOf(id);
    this.#paper = {from, scale: 1 / ((PAPER[this.#look.paper] ?? 1) * grid)};
  }

  /** Take all the paint off. */
  clear() {
    for ( const {paint, middle, mesh} of this.#tiles.values() ) {
      mesh.destroy();
      paint.destroy(true);
      middle?.destroy(true);
      used -= this.#texels;
    }
    this.#tiles.clear();
    this.#sharpness = null;
  }

  destroy(options) {
    if ( this.destroyed ) return;
    this.clear();
    this.#streaks?.destroy();
    super.destroy(options);
  }

  get #texels() {
    return ((TILE * this.#sharpness) ** 2) * (this.#look.rim ? 2 : 1);
  }

  /** The tile at a place in the grid of tiles, laid if it isn't there yet. */
  #tile(key, i, j) {
    const old = this.#tiles.get(key);
    if ( old ) return old;
    // Whole pixels to a tile, or a hair's gap shows between one and the next
    this.#sharpness ??= Math.round(TILE * (used > BUDGET ? 0.75 : Math.clamp(160 / canvas.dimensions.size, 1, 2))) / TILE;
    const blank = () => {
      const picture = PIXI.RenderTexture.create({width: TILE, height: TILE, resolution: this.#sharpness});
      canvas.app.renderer.render(nothing, {renderTexture: picture, clear: true});
      return picture;
    };
    const {rim = 0, grain = 0, opacity, paper} = this.#look;
    const {from, scale} = this.#paper;
    const paint = blank();
    const middle = rim ? blank() : null;
    const part = v => v - Math.floor(v);
    const mesh = this.addChild(tileMesh({
      uPaint: paint,
      uMiddle: middle ?? PIXI.Texture.WHITE,
      uPaper: paper ? paperOf(paper) : PIXI.Texture.WHITE,
      uSheet: [part(((i * TILE) + from[0]) * scale), part(((j * TILE) + from[1]) * scale), scale],
      uColor: this.#rgb,
      uRim: rim,
      uGrain: grain,
      uOpacity: opacity
    }));
    mesh.position.set(i * TILE, j * TILE);
    used += this.#texels;
    const tile = {paint, middle, mesh};
    this.#tiles.set(key, tile);
    return tile;
  }

  /** Sort things into the tiles they fall on: each has a middle and a reach. */
  #sort(things, reach, laid = true) {
    const byTile = new Map();
    for ( const m of things ) {
      const half = reach(m);
      for ( let i = Math.floor((m.x - half) / TILE); i <= Math.floor((m.x + half) / TILE); i++ ) {
        for ( let j = Math.floor((m.y - half) / TILE); j <= Math.floor((m.y + half) / TILE); j++ ) {
          const key = `${i},${j}`;
          // There is nothing to rub out where there is no paint
          if ( !laid && !this.#tiles.has(key) ) continue;
          if ( !byTile.has(key) ) byTile.set(key, {key, i, j, things: []});
          byTile.get(key).things.push(m);
        }
      }
    }
    return byTile.values();
  }

  #render(what, picture, i, j) {
    canvas.app.renderer.render(what, {renderTexture: picture, clear: false,
      transform: new PIXI.Matrix(1, 0, 0, 1, -i * TILE, -j * TILE)});
  }

  /** Press a picture onto the tiles: marks are {x, y, size, angle, alpha}. */
  #press(marks, texture, {erase = false, reach = 1} = {}) {
    for ( const {key, i, j, things} of this.#sort(marks, m => (m.size / 2) * reach, !erase) ) {
      const tile = this.#tile(key, i, j);
      while ( spare.length < things.length ) {
        const s = new PIXI.Sprite();
        s.anchor.set(0.5);
        spare.push(s);
      }
      const lay = (picture, scale, thick) => {
        row.removeChildren();
        things.forEach((m, n) => {
          const s = spare[n];
          s.texture = texture;
          s.position.set(m.x, m.y);
          s.width = s.height = m.size * scale;
          s.rotation = m.angle ?? 0;
          s.alpha = (m.alpha ?? 1) * thick;
          s.blendMode = erase ? PIXI.BLEND_MODES.ERASE : PIXI.BLEND_MODES.NORMAL;
          row.addChild(s);
        });
        this.#render(row, picture, i, j);
      };
      lay(tile.paint, 1, 1);
      if ( tile.middle && !erase ) lay(tile.middle, 0.8, 0.5);
    }
    row.removeChildren();
  }

  /** Lay a length of the dry brush's ribbon. */
  #unroll(pairs) {
    const n = pairs.length;
    const start = (this.#seed % 997) / 997;
    const at = new Float32Array(n * 4);
    const streak = new Float32Array(n * 4);
    const wet = new Float32Array(n * 2);
    const index = new Uint32Array((n - 1) * 6);
    pairs.forEach((p, i) => {
      at.set([p.x + p.dx, p.y + p.dy, p.x - p.dx, p.y - p.dy], i * 4);
      const v = start + (p.along / RUN);
      streak.set([1, v, 0, v], i * 4);
      wet.set([p.wet, p.wet], i * 2);
      if ( i ) index.set([(2 * i) - 2, (2 * i) - 1, 2 * i, (2 * i) - 1, 2 * i, (2 * i) + 1], (i - 1) * 6);
    });
    const geometry = new PIXI.Geometry()
      .addAttribute("aVertexPosition", at, 2)
      .addAttribute("aStreak", streak, 2)
      .addAttribute("aWet", wet, 1)
      .addIndex(index);
    this.#streaks ??= PIXI.Shader.from(RIBBON_VERTEX, RIBBON_FRAGMENT, {uStreaks: streaksOf()});
    const mesh = new PIXI.Mesh(geometry, this.#streaks);
    for ( const {key, i, j} of this.#sort(pairs, p => (Math.hypot(p.dx, p.dy) * 1.2) + 2) ) {
      this.#render(mesh, this.#tile(key, i, j).paint, i, j);
    }
    mesh.destroy();
  }

  /**
   * Paint a stroke, or go on with one: what was already laid is left alone.
   * @param {number[]} line
   * @param {{width: number, tail?: number, going?: boolean}} options
   */
  stroke(line, {width, tail = 0, going = false}) {
    if ( line.length < 4 ) return;
    const options = {width, tail, going, seed: this.#seed};
    this.laid ??= 0;
    if ( this.#look.ribbon && !isDot(line) ) {
      const pairs = ribbon(line, options);
      if ( pairs.length - this.laid < 1 ) return;
      // Begin at the last pair laid, so the new length joins on
      const fresh = pairs.slice(Math.max(0, this.laid - 1));
      if ( fresh.length < 2 ) return;
      this.#unroll(fresh);
      this.laid = pairs.length;
      return;
    }
    const marks = presses(this.brush, line, options);
    const fresh = marks.slice(this.laid);
    if ( !fresh.length ) return;
    if ( this.#look.tip === "chisel" ) for ( const m of fresh ) m.angle = SLANT;
    this.#press(fresh, tip(this.#look.tip), {reach: 1.45});
    this.laid = marks.length;
  }

  /** Rub a round eraser of radius r from A to B. */
  rub({ax, ay, bx, by, r}) {
    const marks = [];
    const steps = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / (r / 6)));
    for ( let i = 0; i <= steps; i++ ) {
      const t = i / steps;
      marks.push({x: ax + (t * (bx - ax)), y: ay + (t * (by - ay)), size: r * 2});
    }
    this.#press(marks, tip("rubber"), {erase: true});
  }
}

/* -------------------------------------------- */

/** Was this line painted with a brush? */
export function isBrush(document) {
  return !!document.flags?.[ID]?.brush;
}

/** Where a painted stroke has been rubbed, as saved: [{r, points}], measured from the stroke's own corner. */
export function savedRubs(document) {
  return document.flags[ID].rubs ?? [];
}

/** The same, one step at a time. */
export function rubSteps(rubs) {
  return rubs.flatMap(({r, points: p}) => {
    if ( p.length === 2 ) return [{ax: p[0], ay: p[1], bx: p[0], by: p[1], r}];
    const steps = [];
    for ( let i = 2; i < p.length; i += 2 ) steps.push({ax: p[i - 2], ay: p[i - 1], bx: p[i], by: p[i + 1], r});
    return steps;
  });
}

/** Each drawing's paint. */
const paints = new WeakMap();

/** Paint a saved stroke afresh, with everything rubbed out of it so far. */
export function paintBrush(drawing, wetSteps = []) {
  const {document, shape} = drawing;
  const {brush, line, tail, from} = document.flags[ID];
  shape.clear();
  paints.get(drawing)?.destroy();
  const paint = shape.addChild(new Paint({brush, color: String(document.strokeColor), id: line, from}));
  // The tiles don't overlap, so the stroke stays even
  paint.alpha = document.strokeAlpha;
  paints.set(drawing, paint);
  paint.stroke(ownPoints(document), {width: document.strokeWidth, tail});
  for ( const step of rubSteps(savedRubs(document)) ) paint.rub(step);
  for ( const step of wetSteps ) paint.rub(step);
}

/** Rub one more step out of a stroke's paint. */
export function rubBrush(drawing, step) {
  const paint = paints.get(drawing);
  if ( paint && !paint.destroyed ) paint.rub(step);
}

export function scrapPaint(drawing) {
  paints.get(drawing)?.destroy();
  paints.delete(drawing);
}

/** Is there any paint left once a stroke has been rubbed? Looks all over it. */
export function anyPaintLeft(document, steps) {
  const {brush, line, tail} = document.flags[ID];
  const under = (x, y) => steps.some(({ax, ay, bx, by, r}) => {
    const dx = bx - ax;
    const dy = by - ay;
    const l = (dx * dx) + (dy * dy);
    const t = l ? Math.clamp((((x - ax) * dx) + ((y - ay) * dy)) / l, 0, 1) : 0;
    return Math.hypot(x - ax - (t * dx), y - ay - (t * dy)) < r * 0.95;
  });
  return samples(brush, ownPoints(document), {width: document.strokeWidth, tail, seed: seedOf(line)})
    .some(([x, y]) => !under(x, y));
}

/* -------------------------------------------- */

/** A little picture of what a brush does, in a color, for the panel. */
export function brushSample(brush, color, w, h) {
  const width = 15 * brushLook(brush).wide;
  const line = [];
  for ( let i = 0; i <= 60; i++ ) {
    const t = i / 60;
    line.push(12 + (t * (w - 24)), (h / 2) - (Math.sin(t * Math.PI * 2) * (h * 0.2)));
  }
  const paint = new Paint({brush, color, id: "sample", grid: 45});
  paint.stroke(line, {width, tail: length(line) * 0.2});
  const picture = PIXI.RenderTexture.create({width: w, height: h, resolution: 2});
  canvas.app.renderer.render(paint, {renderTexture: picture, clear: true});
  const c = canvas.app.renderer.extract.canvas(picture);
  paint.destroy();
  picture.destroy(true);
  return c;
}
