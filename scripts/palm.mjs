/**
 * Palm rejection. The browser says whether a touch is a pen or skin. Once a pen has been seen, skin on the map does nothing
 * while Inkling is drawing, until the page is reloaded. Without a pen, a finger draws as always.
 * Buttons and windows still answer to a finger, and so does the map outside drawing mode.
 */
let pen = false;

/** Touches on the map that count as a palm, from landing to lifting. */
const palms = new Set();

/** Remember that there is a pen: a hovering one counts too. */
export function lookForPen({pointerType}) {
  if ( pointerType === "pen" ) pen = true;
}

/** A touch has landed on the map while Inkling is drawing. Is it a palm? */
export function landed({pointerType, pointerId}) {
  if ( !pen || (pointerType !== "touch") ) return false;
  palms.add(pointerId);
  return true;
}

/** This touch was drawing, but then a pen came down: it was the palm all along. */
export function wasPalm(pointerId) {
  palms.add(pointerId);
}

export function isPalm({pointerId}) {
  return palms.has(pointerId);
}

export function lifted({pointerId}) {
  palms.delete(pointerId);
}
