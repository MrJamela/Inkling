/** The ring at the mouse that shows how big the tool in hand is. */
import {overlay} from "./common.mjs";

let ring = null;

/** @param {number} r   The radius, in scene units */
export function showRing({x, y}, r) {
  if ( !ring || ring.destroyed ) ring = overlay().addChild(new PIXI.Graphics());
  // A white ring edged in black shows on any map; a very fine tool still gets a ring you can find
  const px = 1 / canvas.stage.scale.x;
  const size = Math.max(r, 3 * px);
  ring.clear();
  ring.lineStyle({width: 4 * px, color: 0x000000, alpha: 0.6}).drawCircle(x, y, size);
  ring.lineStyle({width: 2 * px, color: 0xFFFFFF, alpha: 1}).drawCircle(x, y, size);
}

export function hideRing() {
  if ( ring && !ring.destroyed ) ring.destroy();
  ring = null;
}
