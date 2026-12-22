/** Things the pen, the eraser and the hooks all share. */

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

/** Where the mouse was last seen, and whether it was over the map rather than a window or a button. */
export const mouse = {x: 0, y: 0, overMap: false};

export function trackMouse(event) {
  mouse.x = event.clientX;
  mouse.y = event.clientY;
  mouse.overMap = event.target === canvas.app?.view;
}

/** From the screen to the scene. */
export function toScene(x, y) {
  return canvas.canvasCoordinatesFromClient({x, y});
}

/** Every position the mouse passed through since the last event, so quick curves stay round. */
export function positions(event) {
  const all = event.getCoalescedEvents?.() ?? [];
  return (all.length ? all : [event]).map(e => toScene(e.clientX, e.clientY));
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

/** Paint lines with round ends and round corners, like a felt pen. */
export function paint(graphics, lines, {width, color}) {
  graphics.clear();
  graphics.lineStyle({width, color, alpha: 1, cap: PIXI.LINE_CAP.ROUND, join: PIXI.LINE_JOIN.ROUND});
  for ( const line of lines ) {
    graphics.moveTo(line[0], line[1]);
    for ( let i = 2; i < line.length; i += 2 ) graphics.lineTo(line[i], line[i + 1]);
  }
  // Finish the last line while the pen still has its colour: PIXI would otherwise draw it with none
  graphics.finishPoly();
  graphics.line.reset();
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

/** A saved line's points, in scene coordinates. */
export function scenePoints({x, y, rotation, shape}) {
  const points = shape.points.map((v, i) => v + (i % 2 ? y : x));
  return rotation ? turn(points, rotation, x + (shape.width / 2), y + (shape.height / 2)) : points;
}

/** The other way: scene coordinates to the line's own, for painting into its graphic. */
export function localPoints({x, y, rotation, shape}, points) {
  const flat = rotation ? turn(points, -rotation, x + (shape.width / 2), y + (shape.height / 2)) : points;
  return flat.map((v, i) => v - (i % 2 ? y : x));
}
