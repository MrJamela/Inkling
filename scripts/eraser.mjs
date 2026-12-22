import {SEND_EVERY, isOurs, localPoints, mayDraw, mouse, overlay, paint, positions, scenePoints, send, toScene}
  from "./common.mjs";
import {cut, length} from "./geometry.mjs";
import {placed} from "./pen.mjs";

/** The eraser's radius on the screen, in pixels: zoom in for finer work, like a paint program. */
const RADIUS = 14;

/** Everyone's erasing that isn't saved yet: id → {user, scene, level, path: [{ax, ay, bx, by, r}]} */
const rubs = new Map();

/** What is left of each line under those erasers, until it is saved: drawing id → lines in scene coordinates */
const left = new Map();

/** You rub out your own lines; the GM rubs out anyone's. Locked lines stay. */
function mayRub(document, {user, level}) {
  if ( !isOurs(document) || document.locked ) return false;
  if ( level && document.levels.size && !document.levels.has(level) ) return false;
  const who = game.users.get(user);
  return !!who && document.testUserPermission(who, "OWNER");
}

/** The eraser plus half the pen's thickness: any ink it touches goes, right up to its edge. */
function rubbed(lines, document, rub) {
  return cut(lines, {...rub, r: rub.r + (document.strokeWidth / 2)});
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

/** Paint one of our lines: whole, or what the erasers have left of it so far. */
export function paintSaved(drawing) {
  const {document, shape} = drawing;
  if ( !shape || shape.destroyed ) return;
  const lines = left.get(document.id)?.map(l => localPoints(document, l)) ?? [document.shape.points];
  paint(shape, lines, {width: document.strokeWidth, color: document.strokeColor});
}

/** A saved line changed while somebody is erasing: work out again what is left of it. */
export function reconsider(drawing) {
  const {document} = drawing;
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
}

export function forgetAll(userId) {
  for ( const [id, rub] of rubs ) if ( !userId || (rub.user === userId) ) forget(id);
}

/* -------------------------------------------- */

/** One pass of the eraser, from the key going down to the key coming up. */
export class Eraser {
  static start() {
    return mayDraw() ? new Eraser() : null;
  }

  constructor() {
    this.scene = canvas.scene;
    this.id = foundry.utils.randomID();
    this.rub = {user: game.user.id, scene: canvas.scene.id, level: canvas.level?.id ?? null, path: []};
    this.unsent = [];
    this.at = null;
    this.ring = overlay().addChild(new PIXI.Graphics());
    rubs.set(this.id, this.rub);
    if ( mouse.overMap ) this.#to(toScene(mouse.x, mouse.y));
  }

  #to({x, y}) {
    const r = RADIUS / canvas.stage.scale.x;
    const from = this.at ?? {x, y};
    const step = {ax: from.x, ay: from.y, bx: x, by: y, r};
    this.at = {x, y};
    apply(this.rub, step);
    this.unsent.push(step);
    // A white ring edged in black shows on any map
    const px = 1 / canvas.stage.scale.x;
    if ( this.ring.destroyed ) return;
    this.ring.clear();
    this.ring.lineStyle({width: 4 * px, color: 0x000000, alpha: 0.6}).drawCircle(x, y, r);
    this.ring.lineStyle({width: 2 * px, color: 0xFFFFFF, alpha: 1}).drawCircle(x, y, r);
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

  async end() {
    this.#send();
    if ( !this.ring.destroyed ) this.ring.destroy();
    // One save at a time, so a second quick pass starts from the result of the first
    const saving = Eraser.#saving.then(() => this.#save());
    Eraser.#saving = saving.catch(() => {});
    try {
      await saving;
    } catch(error) {
      ui.notifications.error("My Quickdraw: that erasing couldn't be saved.");
      console.error(error);
    }
    forget(this.id);
    send("rubbed", {scene: this.rub.scene, id: this.id});
  }

  static #saving = Promise.resolve();

  /** Each line the eraser touched is shortened, split into pieces, or deleted, all in one go. */
  async #save() {
    const updates = [];
    const creations = [];
    const ids = [];
    for ( const document of this.scene.drawings ) {
      if ( !mayRub(document, this.rub) ) continue;
      const lines = rubbedAlong(document, this.rub.path);
      if ( !lines ) continue;
      if ( !lines.length ) {
        ids.push(document.id);
        continue;
      }
      const [longest, ...rest] = lines.sort((a, b) => length(b) - length(a)).map(placed);
      updates.push({_id: document.id, ...longest});
      for ( const piece of rest ) {
        const data = document.toObject();
        delete data._id;
        creations.push({...data, ...piece});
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
