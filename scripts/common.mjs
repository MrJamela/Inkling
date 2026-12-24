/** Things the pen, the eraser and the hooks all share. */

import {swell, withPress} from "./geometry.mjs";

export const ID = "my-quickdraw";
export const SOCKET = `module.${ID}`;

/** How often a line in progress is sent to everyone else, in milliseconds. */
export const SEND_EVERY = 50;

export function send(type, data) {
  game.socket.emit(SOCKET, {type, user: game.user.id, ...data});
}

/** Is this one of our own lines? Other drawings on the map are never touched. */
export function isOurs(document) {
  return !!document.flags?.[ID]?.line && (document.shape?.type === "p");
}

/** Where the mouse was last seen, whether it was over the map rather than a window or a button, and how hard it pressed. */
export const mouse = {x: 0, y: 0, overMap: false, press: null};

/**
 * How hard a pen is pressed, or null for a mouse, a finger, or a pen that isn't touching. An ordinary writing hand, about a
 * quarter of what an Apple Pencil can feel, comes out as 1; the gentle curve leaves most of the room to light touches.
 */
export function pressOf({pointerType, pressure, buttons}) {
  if ( (pointerType !== "pen") || !(buttons & 1) ) return null;
  // Exactly a half is what a pen that can't feel pressure always says
  if ( pressure === 0.5 ) return 1;
  return Math.round(176.3 * (1 - Math.exp(-3.35 * pressure))) / 100;
}

export function trackMouse(event) {
  mouse.x = event.clientX;
  mouse.y = event.clientY;
  mouse.overMap = event.target === canvas.app?.view;
  mouse.press = pressOf(event);
}

/** From the screen to the scene. */
export function toScene(x, y) {
  return canvas.canvasCoordinatesFromClient({x, y});
}

/** Every position the mouse passed through since the last event, so quick curves stay round, and how hard it pressed. */
export function positions(event) {
  const all = event.getCoalescedEvents?.() ?? [];
  return (all.length ? all : [event]).map(e => {
    const {x, y} = toScene(e.clientX, e.clientY);
    return {x, y, press: pressOf(e)};
  });
}

/** Drawing needs Foundry's own permission. Say so rather than failing quietly. */
export function mayDraw() {
  if ( !canvas.ready ) return false;
  if ( game.user.can("DRAWING_CREATE") ) return true;
  ui.notifications.warn("You don't have permission to draw. Your GM can turn on Use Drawing Tools under User Permissions.");
  return false;
}

/* -------------------------------------------- */
/*  Painting                                    */
/* -------------------------------------------- */

/**
 * Make a whole graphic see-through at once, so a line stays even where it crosses itself or its pieces overlap.
 * A solid one is left alone: this costs a picture of its own every frame.
 */
export function seeThrough(graphics, opacity = 1) {
  if ( opacity >= 1 ) {
    if ( graphics.filters ) graphics.filters = null;
    return;
  }
  const filter = graphics.filters?.[0] ?? new PIXI.AlphaFilter();
  const {renderer} = canvas.app;
  filter.alpha = opacity;
  // As sharp and as smooth at the edges as a solid line
  filter.resolution = renderer.resolution;
  filter.multisample = renderer.multisample;
  graphics.filters ??= [filter];
}

/** Paint lines with round ends and round corners, like a felt pen. */
export function paint(graphics, lines, {width, color}) {
  graphics.clear();
  for ( const line of lines ) if ( line.press ) paintPressed(graphics, line, {width, color});
  lines = lines.filter(line => !line.press);
  if ( !lines.length ) return;
  graphics.lineStyle({width, color, alpha: 1, cap: PIXI.LINE_CAP.ROUND, join: PIXI.LINE_JOIN.ROUND});
  for ( const line of lines ) {
    graphics.moveTo(line[0], line[1]);
    for ( let i = 2; i < line.length; i += 2 ) graphics.lineTo(line[i], line[i + 1]);
  }
  // Finish the last line while the pen still has its colour: PIXI would otherwise draw it with none
  graphics.finishPoly();
  graphics.line.reset();
}

/**
 * Paint a line that is thick where it was pressed hard and thin where it wasn't: each stretch is one shape, round at both
 * ends. Goes on from a point already reached, so a long line in progress isn't painted all over again.
 */
export function paintPressed(graphics, line, {width, color}, from = 0) {
  const at = i => ({x: line[2 * i], y: line[(2 * i) + 1], r: (width / 2) * swell(line.press[i])});
  graphics.beginFill(color, 1);
  for ( let i = from; i < (line.length / 2) - 1; i++ ) {
    const a = at(i);
    const b = at(i + 1);
    const gap = Math.hypot(b.x - a.x, b.y - a.y);
    // One end swallows the other: a dot, or a hand that pressed down in place
    if ( gap <= Math.abs(a.r - b.r) ) {
      const c = a.r > b.r ? a : b;
      graphics.drawCircle(c.x, c.y, c.r);
      continue;
    }
    const way = Math.atan2(b.y - a.y, b.x - a.x);
    const lean = Math.acos((a.r - b.r) / gap);
    const shape = [];
    const arc = ({x, y, r}, first, last) => {
      const steps = Math.max(3, Math.ceil((last - first) / Math.acos(1 - Math.min(0.5, 0.12 / r))));
      for ( let s = 0; s <= steps; s++ ) {
        const angle = first + ((last - first) * (s / steps));
        shape.push(x + (Math.cos(angle) * r), y + (Math.sin(angle) * r));
      }
    };
    arc(b, way - lean, way + lean);
    arc(a, way + lean, way - lean + (Math.PI * 2));
    graphics.drawPolygon(shape);
  }
  graphics.endFill();
}

let layer = null;

/** Our own sheet on top of the map, at the height of Foundry's drawings: lines in progress and the eraser's ring. */
export function overlay() {
  if ( layer && !layer.destroyed && (layer.parent === canvas.interface) ) return layer;
  layer = new PIXI.Container();
  layer.eventMode = "none";
  layer.interactiveChildren = false;
  layer.zIndex = CONFIG.Canvas.groups.interface.zIndexDrawings ?? 0;
  return canvas.interface.addChild(layer);
}

/** Turn points around a centre. */
function turn(points, degrees, cx, cy) {
  const a = Math.toRadians(degrees);
  const cos = Math.cos(a);
  const sin = Math.sin(a);
  const out = [];
  for ( let i = 0; i < points.length; i += 2 ) {
    const x = points[i] - cx;
    const y = points[i + 1] - cy;
    out.push(cx + (x * cos) - (y * sin), cy + (x * sin) + (y * cos));
  }
  return out;
}

/** A saved line's points, from its own corner, with the pressure they were drawn with. */
export function ownPoints({shape, flags}) {
  return withPress(shape.points.slice(), flags[ID].press);
}

/** A saved line's points, in scene coordinates. */
export function scenePoints(document) {
  const {x, y, rotation, shape} = document;
  const own = ownPoints(document);
  const points = own.map((v, i) => v + (i % 2 ? y : x));
  return withPress(rotation ? turn(points, rotation, x + (shape.width / 2), y + (shape.height / 2)) : points, own.press);
}

/** The other way: scene coordinates to the line's own, for painting into its graphic. */
export function localPoints({x, y, rotation, shape}, points) {
  const flat = rotation ? turn(points, -rotation, x + (shape.width / 2), y + (shape.height / 2)) : points;
  return withPress(flat.map((v, i) => v - (i % 2 ? y : x)), points.press);
}
