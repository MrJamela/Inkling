/**
 * Brush, color, thickness and transparency: a palette button in Foundry's toolbar, and the panel it opens.
 * Everyone has their own.
 */
import {ID} from "./common.mjs";
import {brushSample} from "./brush.mjs";
import {BRUSHES} from "./strokes.mjs";

const TOOL = `${ID}-color`;

const COLORS = {
  Red: "#d0312d",
  Orange: "#f07d1a",
  Yellow: "#f5cf1b",
  Green: "#2f9e44",
  Blue: "#2563d9",
  Purple: "#8b3fd1",
  Pink: "#ec5fa3",
  Brown: "#7a4a24",
  White: "#ffffff",
  Black: "#1a1a1a"
};

/** What the pen and the brush draw with: the chosen color, or your own Foundry color until you choose one. */
export function inkColor() {
  const chosen = game.settings.get(ID, "color");
  return /^#[0-9a-f]{6}$/i.test(chosen) ? chosen : game.user.color.css;
}

/** Which brush the Paintbrush paints with. */
export function inkBrush() {
  const chosen = game.settings.get(ID, "brush");
  return Object.hasOwn(BRUSHES, chosen) ? chosen : "dry";
}

/** The slider runs from a quarter of the usual thickness to four times it, with the usual in the middle. */
const REACH = 2;

/** How many times the usual thickness the pen and the brush draw with, and the eraser rubs with. */
export function inkThickness() {
  return 2 ** Math.clamp(Number(game.settings.get(ID, "thickness")) || 0, -REACH, REACH);
}

/** The faintest the transparency slider goes: any less and a line can't be found again. */
const FAINTEST = 0.1;

/** How solid the pen and the brush draw, from FAINTEST to 1. The eraser always rubs all the way. */
export function inkOpacity() {
  return Math.clamp(Number(game.settings.get(ID, "opacity")) || 1, FAINTEST, 1);
}

/** The dot on the toolbar button. */
export function showColor() {
  document.documentElement.style.setProperty(`--${ID}-color`, inkColor());
}

export function registerColor() {
  game.settings.register(ID, "color", {scope: "user", config: false, type: String, default: "", onChange: showColor});
  game.settings.register(ID, "brush", {scope: "user", config: false, type: String, default: "dry"});
  game.settings.register(ID, "thickness", {scope: "user", config: false, type: Number, default: 0});
  game.settings.register(ID, "opacity", {scope: "user", config: false, type: Number, default: 1});
  // Linked from here rather than module.json, which Foundry only reads again when it restarts
  const link = document.createElement("link");
  link.rel = "stylesheet";
  link.href = foundry.utils.getRoute(`modules/${ID}/styles/color.css`);
  document.head.append(link);
}

/** The button sits with the token tools, where Foundry starts, and with the drawing tools. */
export function addButton(controls) {
  if ( !game.user.can("DRAWING_CREATE") ) return;
  for ( const name of ["tokens", "drawings"] ) {
    const tools = controls[name]?.tools;
    if ( !tools ) continue;
    tools[TOOL] = colorButton(tools);
  }
}

/** The palette button, to go after the tools given. */
export function colorButton(tools) {
  return {
    name: TOOL,
    order: Math.max(0, ...Object.values(tools).map(t => t.order ?? 0)) + 1,
    title: "Brush, Color, Thickness and Transparency",
    icon: "fa-solid fa-palette",
    button: true,
    onChange: toggle
  };
}

/* -------------------------------------------- */

let panel = null;

const button = () => document.querySelector(`#scene-controls button[data-tool="${TOOL}"]`);

export function closeColors() {
  if ( panel ) game.tooltip.deactivate();
  panel?.remove();
  panel = null;
  window.removeEventListener("pointerdown", onOutside, {capture: true});
  window.removeEventListener("keydown", onKey, {capture: true});
}

function onOutside(event) {
  // The button itself closes the panel with its own click
  if ( !panel?.contains(event.target) && !button()?.contains(event.target) ) closeColors();
}

function onKey(event) {
  if ( event.key !== "Escape" ) return;
  event.preventDefault();
  event.stopImmediatePropagation();
  closeColors();
}

function choose(color) {
  closeColors();
  return game.settings.set(ID, "color", color);
}

function swatch(name, color, chosen, onClick) {
  const el = document.createElement("button");
  el.type = "button";
  el.className = "swatch";
  el.style.setProperty("--swatch", color);
  el.dataset.tooltip = name;
  el.ariaLabel = name;
  el.ariaPressed = String(chosen);
  el.addEventListener("click", onClick);
  return el;
}

/** The brushes, each shown as a stroke of its own in your color. */
function brushes() {
  const el = document.createElement("div");
  el.className = "brushes";
  for ( const [name, {title}] of Object.entries(BRUSHES) ) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "brush";
    b.dataset.brush = name;
    b.ariaPressed = String(name === inkBrush());
    const label = document.createElement("span");
    label.textContent = title;
    b.append(brushSample(name, inkColor(), 104, 40), label);
    b.addEventListener("click", () => chooseBrush(name));
    el.append(b);
  }
  return el;
}

/** The panel stays open, so a color can follow. In drawing mode the Paintbrush comes to hand. */
async function chooseBrush(name) {
  for ( const b of panel?.querySelectorAll(".brush") ?? [] ) b.ariaPressed = String(b.dataset.brush === name);
  await game.settings.set(ID, "brush", name);
  if ( (ui.controls.control?.name === ID) && (ui.controls.tool?.name !== "paintbrush") ) {
    await ui.controls.activate({control: ID, tool: "paintbrush"});
  }
}

/** Any other color, from the computer's own color picker. */
function anyColor(color, chosen) {
  const el = document.createElement("label");
  el.className = `swatch any${chosen ? " chosen" : ""}`;
  if ( chosen ) el.style.setProperty("--swatch", color);
  el.dataset.tooltip = "Any Color";
  const input = document.createElement("input");
  input.type = "color";
  input.value = color;
  input.ariaLabel = "Any Color";
  input.addEventListener("input", () => {
    el.classList.add("chosen");
    el.style.setProperty("--swatch", input.value);
  });
  input.addEventListener("change", () => choose(input.value));
  el.append(input);
  return el;
}

/** Thin to thick, or see-through to solid. The panel stays open while you slide. */
function slider(setting, label, value, range) {
  const el = document.createElement("div");
  el.className = `slider ${label.toLowerCase()}`;
  const input = document.createElement("input");
  Object.assign(input, {type: "range", ...range, ariaLabel: label});
  input.value = value;
  input.addEventListener("change", () => {
    game.settings.set(ID, setting, Number(input.value));
    // Let go of the slider, so the drawing keys go to the map
    input.blur();
  });
  el.append(input);
  return el;
}

function toggle() {
  if ( panel ) return closeColors();
  const anchor = button()?.getBoundingClientRect();
  if ( !anchor ) return;
  const chosen = game.settings.get(ID, "color");
  const known = Object.values(COLORS);
  panel = document.createElement("div");
  panel.id = `${ID}-colors`;
  const yours = swatch("Your Player Color", game.user.color.css, !chosen, () => choose(""));
  yours.innerHTML = `<i class="fa-solid fa-user" inert></i>`;
  panel.append(
    yours,
    ...Object.entries(COLORS).map(([name, color]) => swatch(name, color, chosen === color, () => choose(color))),
    anyColor(inkColor(), !!chosen && !known.includes(chosen))
  );
  const swatches = [...panel.children];
  panel.prepend(brushes());
  panel.style.setProperty("--ink", inkColor());
  panel.append(
    slider("thickness", "Thickness", game.settings.get(ID, "thickness"), {min: -REACH, max: REACH, step: 0.25}),
    slider("opacity", "Transparency", inkOpacity(), {min: FAINTEST, max: 1, step: 0.05})
  );
  // The names open away from the other row, and the button's own name makes way for the swatches
  swatches.forEach((el, i) => el.dataset.tooltipDirection = i < 6 ? "UP" : "DOWN");
  game.tooltip.deactivate();
  document.body.append(panel);
  // Beside the button, level with its middle, and never off the screen
  const {width, height} = panel.getBoundingClientRect();
  const top = anchor.top + (anchor.height / 2) - (height / 2);
  panel.style.left = `${Math.min(anchor.right + 10, window.innerWidth - width - 8)}px`;
  panel.style.top = `${Math.clamp(top, 8, window.innerHeight - height - 8)}px`;
  window.addEventListener("pointerdown", onOutside, {capture: true});
  window.addEventListener("keydown", onKey, {capture: true});
}
