/**
 * Inkling: hold a key and move the mouse to draw on the map; hold another to paint, another to rub out.
 * Or switch on drawing mode in the toolbar, and draw with the mouse button.
 * Lines are ordinary Foundry drawings, so they stay with the scene (and survive this module being switched off).
 */
import {ID, SOCKET, isOurs, mouse, trackMouse} from "./common.mjs";
import {scrapPaint} from "./brush.mjs";
import {addButton, closeColors, registerColor, showColor} from "./color.mjs";
import {addMode, borrow, keepMode, modeTool, restoreMode, showMode} from "./mode.mjs";
import {isPalm, landed, lifted, lookForPen, wasPalm} from "./palm.mjs";
import {Brush, Pen, dry, dryAll, onDraw} from "./pen.mjs";
import {Eraser, clearAll, forgetAll, onRub, onRubbed, onSaved, paintSaved, reconsider} from "./eraser.mjs";

/** The pen, the brush or the eraser at work, while its key or the mouse button is down. */
let tool = null;

/** In drawing mode, the mouse, pen or finger that is holding it down: {id, type}. Only that one draws. Null for a key. */
let holder = null;

function pickUp(Tool, by = null) {
  if ( tool ) return true;
  tool = Tool.start({click: !!by});
  holder = by;
  // The mouse button was already down: drop whatever Foundry began with it (its selection box, a token being dragged)
  if ( tool ) canvas.currentMouseManager?.cancel();
  closeColors();
  if ( tool ) borrow(Tool);
  return true;
}

function putDown(Tool) {
  // Letting go of a key doesn't end what the mouse button is drawing
  if ( Tool && (holder || (tool?.constructor !== Tool)) ) return;
  const done = tool;
  tool = null;
  done?.end();
  borrow(null);
}

/** What was being drawn shouldn't have been: leave nothing of it. */
function giveUp() {
  const done = tool;
  tool = null;
  done?.abandon();
  borrow(null);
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
  game.keybindings.register(ID, "undo", {
    name: "Undo",
    hint: "In Inkling's drawing mode, undo your last line instead of the last token move.",
    editable: [{key: "KeyZ", modifiers: ["Control"]}],
    precedence: CONST.KEYBINDING_PRECEDENCE.PRIORITY,
    onDown: () => {
      if ( !modeTool() ) return false;
      if ( !tool ) canvas.drawings.undoHistory();
      return true;
    }
  });
});

Hooks.on("getSceneControlButtons", addButton);

Hooks.on("getSceneControlButtons", addMode);

Hooks.once("ready", () => {
  showColor();
  window.addEventListener("pointermove", event => {
    lookForPen(event);
    if ( isPalm(event) ) return event.stopImmediatePropagation();
    // A second finger, while the first one draws
    if ( tool && holder && (event.pointerId !== holder.id) ) return;
    trackMouse(event);
    // The button came up somewhere we couldn't see. Only a real mouse can say so: Foundry sends itself a move, with no
    // button down, whenever something on the map changes, and that mustn't cut a line short
    const down = event.buttons & 1;
    if ( tool && holder && event.isTrusted && !down ) putDown();
    if ( !holder || down ) tool?.move(event);
    if ( modeTool() ) showMode();
  }, {capture: true, passive: true});

  // The mouse left the window: don't leave its ring behind
  document.documentElement.addEventListener("pointerleave", () => {
    mouse.overMap = false;
    if ( !tool ) showMode();
  });

  // In drawing mode the mouse button draws. Ctrl+click is a Mac's right click, so that stays Foundry's.
  window.addEventListener("pointerdown", event => {
    lookForPen(event);
    const onMap = event.target === canvas.app?.view;
    // The palm often lands just before the pen does
    if ( onMap && tool && (event.pointerType === "pen") && (holder?.type === "touch") ) {
      wasPalm(holder.id);
      giveUp();
    }
    if ( onMap && (tool || (canvas.ready && modeTool())) && landed(event) ) return event.stopImmediatePropagation();
    if ( (event.button !== 0) || event.ctrlKey || tool || !onMap ) return;
    const Tool = canvas.ready ? modeTool() : null;
    if ( !Tool ) return;
    trackMouse(event);
    pickUp(Tool, {id: event.pointerId, type: event.pointerType});
  }, {capture: true});
  for ( const type of ["pointerup", "pointercancel"] ) window.addEventListener(type, event => {
    if ( isPalm(event) ) {
      lifted(event);
      return event.stopImmediatePropagation();
    }
    if ( tool && (event.pointerId === holder?.id) && ((event.button === 0) || (type === "pointercancel")) ) putDown();
  }, {capture: true});

  // While a tool is at work Foundry doesn't hear the mouse button, so drawing doesn't also select or drag tokens
  for ( const type of ["pointerdown", "mousedown"] ) window.addEventListener(type, event => {
    if ( tool && (event.button === 0) && (event.target === canvas.app?.view) ) event.stopImmediatePropagation();
  }, {capture: true});

  // Switching to another window swallows the key's release
  window.addEventListener("blur", () => putDown());

  game.socket.on(SOCKET, message => {
    if ( !canvas.ready ) return;
    switch ( message?.type ) {
      case "draw": return onDraw(message);
      case "drop": return dry(message.id);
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

/** Undone or cleared before Foundry had painted it even once: the line in progress is still standing in for it. */
Hooks.on("deleteDrawing", document => {
  if ( isOurs(document) ) dry(document.flags[ID].line);
});

/** Zooming changes the size of the ring. */
Hooks.on("canvasPan", () => {
  if ( modeTool() ) showMode();
});

Hooks.on("canvasReady", restoreMode);

/** Your own Foundry color can be changed while you play. */
Hooks.on("updateUser", user => {
  if ( user.isSelf ) showColor();
});

Hooks.on("canvasTearDown", () => {
  closeColors();
  keepMode();
  putDown();
  dryAll();
  forgetAll();
});

Hooks.on("userConnected", (user, connected) => {
  if ( connected ) return;
  dryAll(user.id);
  forgetAll(user.id);
});
