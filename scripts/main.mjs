/**
 * My Quickdraw: hold a key and move the mouse to draw on the map; hold another to rub out.
 * Lines are ordinary Foundry drawings, so they stay with the scene (and survive this module being switched off).
 */
import {ID, SOCKET, isOurs, trackMouse} from "./common.mjs";
import {Pen, dry, dryAll, onDraw} from "./pen.mjs";
import {Eraser, forgetAll, onRub, onRubbed, paintSaved, reconsider} from "./eraser.mjs";

/** The pen or the eraser in hand, while its key is down. */
let tool = null;

function pickUp(Tool) {
  if ( tool ) return true;
  tool = Tool.start();
  // The mouse button was already down: drop whatever Foundry began with it (its selection box, a token being dragged)
  if ( tool ) canvas.currentMouseManager?.cancel();
  return true;
}

function putDown(Tool) {
  if ( Tool && !(tool instanceof Tool) ) return;
  const done = tool;
  tool = null;
  done?.end();
}

Hooks.once("init", () => {
  game.keybindings.register(ID, "draw", {
    name: "Draw",
    hint: "Hold and move the mouse to draw on the map.",
    editable: [{key: "KeyV"}],
    onDown: () => pickUp(Pen),
    onUp: () => putDown(Pen)
  });
  game.keybindings.register(ID, "erase", {
    name: "Erase",
    hint: "Hold and move the mouse to rub out your lines. The GM can rub out anyone's.",
    editable: [{key: "KeyG"}],
    onDown: () => pickUp(Eraser),
    onUp: () => putDown(Eraser)
  });
});

Hooks.once("ready", () => {
  window.addEventListener("pointermove", event => {
    trackMouse(event);
    tool?.move(event);
  }, {capture: true, passive: true});

  // While a key is held the mouse button does nothing, so drawing with it down doesn't also select or drag tokens
  for ( const type of ["pointerdown", "mousedown"] ) window.addEventListener(type, event => {
    if ( tool && (event.button === 0) && (event.target === canvas.app?.view) ) event.stopImmediatePropagation();
  }, {capture: true});

  // Switching to another window swallows the key's release
  window.addEventListener("blur", () => putDown());

  game.socket.on(SOCKET, message => {
    if ( !canvas.ready ) return;
    switch ( message?.type ) {
      case "draw": return onDraw(message);
      case "rub": return onRub(message);
      case "rubbed": return onRubbed(message);
    }
  });
});

/** Foundry has just painted a drawing its own way. If it is one of ours, paint it ours. */
Hooks.on("refreshDrawing", (drawing, flags) => {
  const {document} = drawing;
  if ( drawing.isPreview || !isOurs(document) ) return;
  if ( flags.refreshShape || flags.refreshPosition || flags.refreshRotation ) {
    reconsider(drawing);
    paintSaved(drawing);
  }
  dry(document.flags[ID].line);
});

Hooks.on("canvasTearDown", () => {
  putDown();
  dryAll();
  forgetAll();
});

Hooks.on("userConnected", (user, connected) => {
  if ( connected ) return;
  dryAll(user.id);
  forgetAll(user.id);
});
