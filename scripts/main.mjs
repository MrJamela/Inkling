/**
 * My Quickdraw: hold a key and move the mouse to draw on the map; hold another to paint, another to rub out.
 * Lines are ordinary Foundry drawings, so they stay with the scene (and survive this module being switched off).
 */
import {ID, SOCKET, isOurs, trackMouse} from "./common.mjs";
import {scrapPaint} from "./brush.mjs";
import {addButton, closeColors, registerColor, showColor} from "./color.mjs";
import {Brush, Pen, dry, dryAll, onDraw} from "./pen.mjs";
import {Eraser, clearAll, forgetAll, onRub, onRubbed, onSaved, paintSaved, reconsider} from "./eraser.mjs";

/** The pen, the brush or the eraser in hand, while its key is down. */
let tool = null;

function pickUp(Tool) {
  if ( tool ) return true;
  tool = Tool.start();
  // The mouse button was already down: drop whatever Foundry began with it (its selection box, a token being dragged)
  if ( tool ) canvas.currentMouseManager?.cancel();
  closeColors();
  return true;
}

function putDown(Tool) {
  if ( Tool && (tool?.constructor !== Tool) ) return;
  const done = tool;
  tool = null;
  done?.end();
}

Hooks.once("init", () => {
  registerColor();
  game.keybindings.register(ID, "draw", {
    name: "Draw",
    hint: "Hold and move the mouse to draw on the map.",
    editable: [{key: "KeyV"}],
    onDown: () => pickUp(Pen),
    onUp: () => putDown(Pen)
  });
  game.keybindings.register(ID, "paint", {
    name: "Paint",
    hint: "Hold and move the mouse to paint on the map with a brush.",
    editable: [{key: "KeyH"}],
    onDown: () => pickUp(Brush),
    onUp: () => putDown(Brush)
  });
  game.keybindings.register(ID, "erase", {
    name: "Erase",
    hint: "Hold and move the mouse to rub out your lines. The GM can rub out anyone's.",
    editable: [{key: "KeyG"}],
    onDown: () => pickUp(Eraser),
    onUp: () => putDown(Eraser)
  });
  game.keybindings.register(ID, "clear", {
    name: "Clear All",
    hint: "Clear all your lines from the scene. For the GM, everyone's. Asks first.",
    editable: [{key: "KeyG", modifiers: ["Shift"]}],
    onDown: () => {
      if ( !tool ) clearAll();
      return true;
    }
  });
});

Hooks.on("getSceneControlButtons", addButton);

Hooks.once("ready", () => {
  showColor();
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
  if ( !isOurs(document) ) return;
  if ( flags.refreshShape || flags.refreshPosition || flags.refreshRotation ) {
    reconsider(drawing);
    paintSaved(drawing);
  }
  if ( !drawing.isPreview ) dry(document.flags[ID].line);
});

Hooks.on("updateDrawing", (document, changed) => {
  if ( isOurs(document) && changed.flags?.[ID] ) onSaved(document);
});

Hooks.on("destroyDrawing", scrapPaint);

/** Your own Foundry color can be changed while you play. */
Hooks.on("updateUser", user => {
  if ( user.isSelf ) showColor();
});

Hooks.on("canvasTearDown", () => {
  closeColors();
  putDown();
  dryAll();
  forgetAll();
});

Hooks.on("userConnected", (user, connected) => {
  if ( connected ) return;
  dryAll(user.id);
  forgetAll(user.id);
});
