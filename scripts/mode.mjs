/**
 * Drawing mode: Inkling's own group in Foundry's toolbar. Its tool stays in hand until another one is chosen,
 * and the mouse button draws, as in a paint program.
 */
import {ID, mouse, toScene} from "./common.mjs";
import {Brush, Pen} from "./pen.mjs";
import {Eraser} from "./eraser.mjs";
import {colorButton} from "./color.mjs";
import {hideRing, showRing} from "./ring.mjs";

const TOOLS = {
  pen: {Tool: Pen, title: "Pen", icon: "fa-solid fa-pen"},
  paintbrush: {Tool: Brush, title: "Paintbrush", icon: "fa-solid fa-paintbrush"},
  eraser: {Tool: Eraser, title: "Eraser", icon: "fa-solid fa-eraser"}
};

/** The tool that stays in hand, or null outside drawing mode. */
export function modeTool() {
  if ( ui.controls?.control?.name !== ID ) return null;
  return TOOLS[ui.controls.tool?.name]?.Tool ?? null;
}

export function addMode(controls) {
  if ( !game.user.can("DRAWING_CREATE") ) return;
  const tools = {};
  for ( const [name, {title, icon}] of Object.entries(TOOLS) ) {
    tools[name] = {name, title, icon, order: Object.keys(tools).length + 1};
  }
  const button = colorButton(tools);
  tools[button.name] = button;
  controls[ID] = {
    name: ID,
    title: "Inkling",
    icon: "fa-solid fa-pen-nib",
    // Just below Foundry's own drawing tools
    order: (controls.drawings?.order ?? 3) + 0.5,
    activeTool: "pen",
    tools,
    onChange: showMode,
    onToolChange: showMode
  };
}

/** Foundry goes back to its token tools whenever a scene is drawn. Drawing mode stays on until it is switched off. */
let kept = null;

export function keepMode() {
  kept = modeTool() ? ui.controls.tool.name : null;
}

export async function restoreMode() {
  const tool = kept;
  kept = null;
  if ( tool ) await ui.controls.activate({control: ID, tool});
  showMode();
}

/** A tool borrowed with its key for a moment, while another stays in hand. */
let borrowed = null;

export function borrow(Tool) {
  borrowed = Tool;
  showMode();
}

/** In drawing mode the ring takes the place of the arrow over the map. */
export function showMode() {
  const inHand = canvas.ready ? modeTool() : null;
  const Tool = inHand && (borrowed ?? inHand);
  document.body.classList.toggle(`${ID}-mode`, !!Tool);
  if ( Tool && mouse.overMap ) showRing(toScene(mouse.x, mouse.y), Tool.radius());
  else hideRing();
}
