import {anyPaintLeft, isBrush, paintBrush, rubBrush, rubSteps, savedRubs} from "./brush.mjs";
import {ID, SEND_EVERY, isOurs, localPoints, mayDraw, mouse, ownPoints, paint, positions, scenePoints, seeThrough, send,
  toScene}
  from "./common.mjs";
import {inkThickness} from "./color.mjs";
import {cut, length, simplify} from "./geometry.mjs";
import {placed} from "./pen.mjs";
import {brushLook} from "./strokes.mjs";
import {hideRing, showRing} from "./ring.mjs";

/**
 * The eraser's usual radius on the screen, in pixels: zoom in for finer work, like a paint program.
 * The thickness slider makes it smaller or bigger, along with the pen and the brush.
 */
const RADIUS = 14;

/** Everyone's erasing that isn't saved yet: id → {user, scene, level, path: [{ax, ay, bx, by, r}]} */
const rubs = new Map();

/** What is left of each line under those erasers, until it is saved: drawing id → lines in scene coordinates */
const left = new Map();

/** Brush strokes that have been rubbed but not saved yet: their paint is rubbed directly */
const rubbedPaint = new Set();

/** You rub out your own lines; the GM rubs out anyone's. Locked lines stay. */
function mayRub(document, {user, level}) {
  if ( !isOurs(document) || document.locked ) return false;
  if ( level && document.levels.size && !document.levels.has(level) ) return false;
  const who = game.users.get(user);
  return !!who && document.testUserPermission(who, "OWNER");
}

/** The eraser plus half the pen's thickness: any ink it touches goes, right up to its edge. */
function rubbed(lines, document, rub) {
  const {brush} = document.flags[ID];
  return cut(lines, {...rub, half: document.strokeWidth / 2, give: brush ? brushLook(brush).give : 1});
}

/** What a line looks like once a whole path has been rubbed over it, or null if the path missed it. */
function rubbedAlong(document, path) {
  let lines = [scenePoints(document)];
  let touched = false;
  for ( const rub of path ) {
    const next = rubbed(lines, document, rub);
    if ( !next ) continue;
    touched = true;
    lines = next;
    if ( !lines.length ) break;
  }
  return touched ? lines : null;
}

/** The steps of a path that pass over a brush stroke, measured from the stroke's own corner like its points. */
function stepsOver(document, path) {
  const line = [scenePoints(document)];
  return path.filter(step => rubbed(line, document, step)).map(step => {
    const [ax, ay, bx, by] = localPoints(document, [step.ax, step.ay, step.bx, step.by]);
    return {ax, ay, bx, by, r: step.r};
  });
}

/** Steps joined up into as few points as will do, for saving. */
function joined(steps) {
  const rubs = [];
  let last = null;
  for ( const {ax, ay, bx, by, r} of steps ) {
    if ( !last || (last.r !== r) || (last.points.at(-2) !== ax) || (last.points.at(-1) !== ay) ) {
      rubs.push(last = {r, points: [ax, ay]});
    }
    if ( (bx !== ax) || (by !== ay) ) last.points.push(bx, by);
  }
  const round = v => Math.round(v * 10) / 10;
  return rubs.map(({r, points}) => ({r: round(r), points: simplify(points, r / 25).map(round)}));
}

/** Paint one of our lines: whole, or what the erasers have left of it so far. */
export function paintSaved(drawing) {
  const {document, shape} = drawing;
  if ( !shape || shape.destroyed ) return;
  if ( isBrush(document) ) {
    const wet = [];
    for ( const rub of rubs.values() ) if ( mayRub(document, rub) ) wet.push(...stepsOver(document, rub.path));
    return paintBrush(drawing, wet);
  }
  const lines = left.get(document.id)?.map(l => localPoints(document, l)) ?? [ownPoints(document)];
  seeThrough(shape, document.strokeAlpha);
  paint(shape, lines, {width: document.strokeWidth, color: document.strokeColor});
}

/** A saved line changed while somebody is erasing: work out again what is left of it. */
export function reconsider(drawing) {
  const {document} = drawing;
  if ( isBrush(document) ) return;
  left.delete(document.id);
  const path = [];
  for ( const rub of rubs.values() ) if ( mayRub(document, rub) ) path.push(...rub.path);
  const lines = path.length ? rubbedAlong(document, path) : null;
  if ( lines ) left.set(document.id, lines);
}

/** One more step of an eraser, shown at once. */
function apply(rub, step) {
  rub.path.push(step);
  for ( const drawing of canvas.drawings.placeables ) {
    const {document} = drawing;
    if ( !mayRub(document, rub) ) continue;
    if ( isBrush(document) ) {
      const [over] = stepsOver(document, [step]);
      if ( !over ) continue;
      rubbedPaint.add(document.id);
      rubBrush(drawing, over);
      continue;
    }
    const lines = rubbed(left.get(document.id) ?? [scenePoints(document)], document, step);
    if ( !lines ) continue;
    left.set(document.id, lines);
    paintSaved(drawing);
  }
}

/** An eraser's work is saved, or abandoned: show the lines as they are stored. */
export function forget(id) {
  const rub = rubs.get(id);
  if ( !rub ) return;
  clearTimeout(rub.timer);
  rubs.delete(id);
  for ( const documentId of [...left.keys()] ) {
    const drawing = canvas.drawings?.get(documentId);
    left.delete(documentId);
    if ( !drawing ) continue;
    reconsider(drawing);
    paintSaved(drawing);
  }
  for ( const documentId of rubbedPaint ) {
    const drawing = canvas.drawings?.get(documentId);
    if ( drawing ) paintSaved(drawing);
  }
  rubbedPaint.clear();
}

/** A brush stroke was saved with new rubbing in it. If we didn't watch it happen, paint it now. */
export function onSaved(document) {
  if ( isBrush(document) && document.object && !rubbedPaint.has(document.id) ) paintSaved(document.object);
}

export function forgetAll(userId) {
  for ( const [id, rub] of rubs ) if ( !userId || (rub.user === userId) ) forget(id);
}

/* -------------------------------------------- */

/** One pass of the eraser, from the key (or the mouse button) going down to it coming up. */
export class Eraser {
  static radius() {
    return (RADIUS * inkThickness()) / canvas.stage.scale.x;
  }

  static start() {
    return mayDraw() ? new Eraser() : null;
  }

  constructor() {
    this.scene = canvas.scene;
    this.id = foundry.utils.randomID();
    this.rub = {user: game.user.id, scene: canvas.scene.id, level: canvas.level?.id ?? null, path: []};
    this.unsent = [];
    this.at = null;
    rubs.set(this.id, this.rub);
    if ( mouse.overMap ) this.#to(toScene(mouse.x, mouse.y));
  }

  #to({x, y}) {
    const r = Eraser.radius();
    const from = this.at ?? {x, y};
    const step = {ax: from.x, ay: from.y, bx: x, by: y, r};
    this.at = {x, y};
    apply(this.rub, step);
    this.unsent.push(step);
    showRing(this.at, r);
  }

  move(event) {
    if ( !this.at && !mouse.overMap ) return;
    for ( const p of positions(event) ) this.#to(p);
    this.timer ??= setTimeout(() => this.#send(), SEND_EVERY);
  }

  #send() {
    clearTimeout(this.timer);
    this.timer = null;
    if ( !this.unsent.length ) return;
    const {scene, level} = this.rub;
    send("rub", {scene, level, id: this.id, path: this.unsent});
    this.unsent = [];
  }

  /** It was a palm, not a pen: put back what it rubbed, on everyone's screen. */
  abandon() {
    clearTimeout(this.timer);
    hideRing();
    forget(this.id);
    send("rubbed", {scene: this.rub.scene, id: this.id});
  }

  async end() {
    this.#send();
    hideRing();
    // One save at a time, so a second quick pass starts from the result of the first
    const saving = Eraser.#saving.then(() => this.#save());
    Eraser.#saving = saving.catch(() => {});
    try {
      await saving;
    } catch(error) {
      ui.notifications.error("Inkling: that erasing couldn't be saved.");
      console.error(error);
    }
    forget(this.id);
    send("rubbed", {scene: this.rub.scene, id: this.id});
  }

  static #saving = Promise.resolve();

  /**
   * Each line the eraser touched is shortened, split into pieces, or deleted, all in one go.
   * A brush stroke stays one stroke, and remembers where it was rubbed.
   */
  async #save() {
    const updates = [];
    const creations = [];
    const ids = [];
    for ( const document of this.scene.drawings ) {
      if ( !mayRub(document, this.rub) ) continue;
      if ( isBrush(document) ) {
        const steps = stepsOver(document, this.rub.path);
        if ( !steps.length ) continue;
        const all = [...savedRubs(document), ...joined(steps)];
        if ( anyPaintLeft(document, rubSteps(all)) ) updates.push({_id: document.id, flags: {[ID]: {rubs: all}}});
        else ids.push(document.id);
        continue;
      }
      const lines = rubbedAlong(document, this.rub.path);
      if ( !lines ) continue;
      if ( !lines.length ) {
        ids.push(document.id);
        continue;
      }
      const [longest, ...rest] = lines.sort((a, b) => length(b) - length(a))
        .map(line => ({...placed(line), ...(line.press ? {flags: {[ID]: {press: line.press}}} : {})}));
      updates.push({_id: document.id, ...longest});
      for ( const piece of rest ) {
        const data = document.toObject();
        delete data._id;
        creations.push({...data, ...piece, flags: foundry.utils.mergeObject(data.flags, piece.flags ?? {})});
      }
    }
    const batch = [];
    if ( creations.length ) batch.push({action: "create", documentName: "Drawing", data: creations, parent: this.scene});
    if ( updates.length ) batch.push({action: "update", documentName: "Drawing", updates, parent: this.scene});
    if ( ids.length ) batch.push({action: "delete", documentName: "Drawing", ids, parent: this.scene});
    if ( batch.length ) await foundry.documents.modifyBatch(batch);
  }
}

/* -------------------------------------------- */

/** Someone else is erasing. */
export function onRub({user, scene, level, id, path}) {
  if ( scene !== canvas.scene?.id ) return;
  if ( !Array.isArray(path) ) return;
  let rub = rubs.get(id);
  if ( !rub ) rubs.set(id, rub = {user, scene, level, path: []});
  for ( const {ax, ay, bx, by, r} of path ) {
    if ( [ax, ay, bx, by, r].every(Number.isFinite) ) apply(rub, {ax, ay, bx, by, r});
  }
}

/** Someone else's erasing is saved. */
export function onRubbed({id}) {
  forget(id);
}

/* -------------------------------------------- */

/** Clear All: every line for the GM, your own for a player. Drawings made with Foundry's own tools stay. */
export async function clearAll() {
  if ( !canvas.ready ) return;
  const scene = canvas.scene;
  const who = {user: game.user.id, level: canvas.level?.id ?? null};
  const mine = () => scene.drawings.filter(d => mayRub(d, who)).map(d => d.id);
  if ( !mine().length ) return void ui.notifications.info("There are no lines to clear.");
  const where = scene.levels.size > 1 ? "level" : "scene";
  const yes = await foundry.applications.api.DialogV2.confirm({
    window: {title: "Clear All"},
    content: `<p>${game.user.isGM ? "Clear everyone's lines" : "Clear all your lines"} from this ${where}?</p>`,
    yes: {label: "Clear All"},
    no: {label: "Cancel"},
    rejectClose: false
  });
  if ( yes !== true ) return;
  const ids = mine();
  if ( ids.length ) await scene.deleteEmbeddedDocuments("Drawing", ids);
}
