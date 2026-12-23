/**
 * The image paintbrush: a picture of bristles stamped along a stroke, painted into real pixels.
 * What is saved is the stroke and where it was rubbed; every screen paints the same picture from that.
 */
import {ID} from "./common.mjs";
import {brushStamps} from "./geometry.mjs";

/** Paint is kept in square tiles, only where there is some, so a long thin stroke doesn't need a map-sized picture. */
const TILE = 256;

/** Paint pictures on screen, in pixels: past the budget, new strokes are painted at a plainer sharpness. */
const BUDGET = 60e6;
let used = 0;

let bristles = null;
let rubber = null;

/** The brush seen end on: a scatter of bristles, a little random but always the same. */
function bristlePicture() {
  if ( bristles?.valid && bristles.baseTexture ) return bristles;
  const size = 256;
  const c = document.createElement("canvas");
  c.width = c.height = size;
  const x = c.getContext("2d");
  let seed = 11;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  x.fillStyle = "#fff";
  for ( let i = 0; i < 90; i++ ) {
    const a = random() * Math.PI * 2;
    const d = Math.sqrt(random());
    const r = size * (0.011 + (random() * 0.039));
    x.globalAlpha = Math.min(1, 0.25 + (random() * 0.75 * (1 - ((0.85 * d) ** 3))));
    x.beginPath();
    x.arc((size / 2) + (Math.cos(a) * d * size * 0.16), (size / 2) + (Math.sin(a) * d * size * 0.45), r, 0, Math.PI * 2);
    x.fill();
  }
  return bristles = PIXI.Texture.from(c);
}

/** The eraser's tip: solid, with a slightly soft edge. */
function rubberPicture() {
  if ( rubber?.valid && rubber.baseTexture ) return rubber;
  const size = 64;
  const c = document.createElement("canvas");
  c.width = c.height = size;
  const x = c.getContext("2d");
  const g = x.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0, "rgba(255,255,255,1)");
  g.addColorStop(0.82, "rgba(255,255,255,1)");
  g.addColorStop(1, "rgba(255,255,255,0)");
  x.fillStyle = g;
  x.fillRect(0, 0, size, size);
  return rubber = PIXI.Texture.from(c);
}

/** A reusable row of little pictures, so painting doesn't make thousands of new ones. */
const row = new PIXI.Container();
const nothing = new PIXI.Container();
const spare = [];

/* -------------------------------------------- */

/** One stroke's paint. */
export class Paint extends PIXI.Container {
  #tiles = new Map();
  #sharpness = null;

  get #texels() {
    return Math.round(TILE * this.#sharpness) ** 2;
  }

  /** Take all the paint off. */
  clear() {
    for ( const {picture, sprite} of this.#tiles.values() ) {
      sprite.destroy();
      picture.destroy(true);
      used -= this.#texels;
    }
    this.#tiles.clear();
    this.#sharpness = null;
  }

  destroy(options) {
    if ( this.destroyed ) return;
    this.clear();
    super.destroy(options);
  }

  /** Press pictures onto the tiles they fall on: marks are {x, y, size, angle, alpha}. */
  #press(marks, texture, {color = 0xFFFFFF, erase = false, reach}) {
    const byTile = new Map();
    for ( const m of marks ) {
      const half = (m.size / 2) * reach;
      for ( let i = Math.floor((m.x - half) / TILE); i <= Math.floor((m.x + half) / TILE); i++ ) {
        for ( let j = Math.floor((m.y - half) / TILE); j <= Math.floor((m.y + half) / TILE); j++ ) {
          const key = `${i},${j}`;
          // There is nothing to rub out where there is no paint
          if ( erase && !this.#tiles.has(key) ) continue;
          if ( !byTile.has(key) ) byTile.set(key, {i, j, marks: []});
          byTile.get(key).marks.push(m);
        }
      }
    }
    for ( const [key, {i, j, marks}] of byTile ) {
      const tile = this.#tiles.get(key) ?? this.#lay(key, i, j);
      while ( spare.length < marks.length ) {
        const s = new PIXI.Sprite();
        s.anchor.set(0.5);
        spare.push(s);
      }
      row.removeChildren();
      marks.forEach((m, n) => {
        const s = spare[n];
        s.texture = texture;
        s.position.set(m.x, m.y);
        s.width = s.height = m.size;
        s.rotation = m.angle ?? 0;
        s.alpha = m.alpha ?? 1;
        s.tint = color;
        s.blendMode = erase ? PIXI.BLEND_MODES.ERASE : PIXI.BLEND_MODES.NORMAL;
        row.addChild(s);
      });
      canvas.app.renderer.render(row, {renderTexture: tile.picture, clear: false,
        transform: new PIXI.Matrix(1, 0, 0, 1, -i * TILE, -j * TILE)});
    }
    row.removeChildren();
  }

  #lay(key, i, j) {
    this.#sharpness ??= used > BUDGET ? 0.75 : Math.clamp(160 / canvas.dimensions.size, 1, 2);
    const picture = PIXI.RenderTexture.create({width: TILE, height: TILE, resolution: this.#sharpness});
    canvas.app.renderer.render(nothing, {renderTexture: picture, clear: true});
    const sprite = this.addChild(new PIXI.Sprite(picture));
    sprite.position.set(i * TILE, j * TILE);
    used += this.#texels;
    const tile = {picture, sprite};
    this.#tiles.set(key, tile);
    return tile;
  }

  stamp(stamps, color) {
    this.#press(stamps, bristlePicture(), {color: PIXI.Color.shared.setValue(color).toNumber(), reach: 1.45});
  }

  /** Rub a round eraser of radius r from A to B. */
  rub({ax, ay, bx, by, r}) {
    const marks = [];
    const steps = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / (r / 6)));
    for ( let i = 0; i <= steps; i++ ) {
      const t = i / steps;
      marks.push({x: ax + (t * (bx - ax)), y: ay + (t * (by - ay)), size: r * 2});
    }
    this.#press(marks, rubberPicture(), {erase: true, reach: 1});
  }
}

/* -------------------------------------------- */

/** A stroke being painted: the part that can no longer change is painted once, only the tail is painted again. */
export class WetPaint extends PIXI.Container {
  #settled = this.addChild(new Paint());
  #tail = this.addChild(new PIXI.Container());
  #done = 0;

  show(line, {width, color, pixel}) {
    const {stamps, sure} = brushStamps(line, width, pixel);
    if ( sure > this.#done ) {
      this.#settled.stamp(stamps.slice(this.#done, sure), color);
      this.#done = sure;
    }
    const tail = stamps.slice(this.#done);
    while ( this.#tail.children.length > tail.length ) this.#tail.removeChildAt(this.#tail.children.length - 1).destroy();
    tail.forEach((m, n) => {
      let s = this.#tail.children[n];
      if ( !s ) {
        s = this.#tail.addChild(new PIXI.Sprite(bristlePicture()));
        s.anchor.set(0.5);
      }
      s.position.set(m.x, m.y);
      s.width = s.height = m.size;
      s.rotation = m.angle;
      s.alpha = m.alpha;
      s.tint = PIXI.Color.shared.setValue(color).toNumber();
    });
  }

  destroy() {
    if ( this.destroyed ) return;
    this.#settled.destroy();
    super.destroy({children: true});
  }
}

/* -------------------------------------------- */

/** Was this line painted with the brush? */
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
  shape.clear();
  let paint = paints.get(drawing);
  if ( !paint || paint.destroyed || (paint.parent !== shape) ) {
    paint?.destroy();
    paint = shape.addChild(new Paint());
    paints.set(drawing, paint);
  }
  paint.clear();
  const {stamps} = brushStamps(document.shape.points, document.strokeWidth);
  paint.stamp(stamps, String(document.strokeColor));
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

/** Is there any paint left once a stroke has been rubbed? Looks at five bristles across, all the way along. */
export function anyPaintLeft(document, steps) {
  const {stamps} = brushStamps(document.shape.points, document.strokeWidth);
  const under = (x, y) => steps.some(({ax, ay, bx, by, r}) => {
    const dx = bx - ax;
    const dy = by - ay;
    const l = (dx * dx) + (dy * dy);
    const t = l ? Math.clamp((((x - ax) * dx) + ((y - ay) * dy)) / l, 0, 1) : 0;
    return Math.hypot(x - ax - (t * dx), y - ay - (t * dy)) < r * 0.95;
  });
  // Every sixth of the brush's width is close enough to look
  const every = Math.max(1, Math.round(document.strokeWidth / 6 / (Math.hypot(stamps[1]?.x - stamps[0].x, stamps[1]?.y - stamps[0].y) || 1)));
  return stamps.some((m, i) => (i % every === 0) && [-0.4, -0.2, 0, 0.2, 0.4].some(k =>
    !under(m.x - (Math.sin(m.angle) * m.size * k), m.y + (Math.cos(m.angle) * m.size * k))));
}
