// The keys of the flowchart editor: which command a key press is, and the list of them ("?"). What a command does is
// flow-editor.js's, which also says whether it did: only then is the browser kept from doing its own.
// Letters are those most drawing tools use (design/figures-next.md in the writer has whose).
import { make } from "./flow-bar.js?v=9V";

const LETTERS = { v: "select", h: "pan", r: "add", o: "ellipse", d: "diamond", t: "text", a: "arrow", f: "area" };
const ALIGN = { KeyA: "left", KeyH: "centre", KeyW: "top", KeyV: "middle" };
const SIDES = { ArrowUp: "top", ArrowRight: "right", ArrowDown: "bottom", ArrowLeft: "left" };

// [name, value] of the command, or null. With Alt it goes by the key and not by what it types, which on a Mac is å and ˙.
export function commandOf(e) {
  const mod = e.ctrlKey || e.metaKey, key = e.key.toLowerCase();
  if ((key === "]" || key === "[") && !e.isComposing && (!(mod || e.altKey) || e.getModifierState("AltGraph"))) return [key === "]" ? "front" : "back"];      // on many keyboards with AltGr
  if (e.isComposing || (mod && e.altKey)) return null;
  if (e.altKey) {
    if (e.shiftKey) return SIDES[e.key] ? ["grow", SIDES[e.key]] : null;
    return ALIGN[e.code] ? ["align", ALIGN[e.code]] : null;
  }
  if (mod) return e.shiftKey ? null : { a: ["all"], d: ["duplicate"] }[key] ?? null;
  if (e.key === "?") return ["keys"];
  if (e.shiftKey) return { Digit1: ["fit"], Digit2: ["fit-chosen"] }[e.code] ?? null;
  return LETTERS[key] ? [LETTERS[key]] : null;
}

const MOD = /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘" : "Ctrl", ALT = MOD === "⌘" ? "⌥" : "Alt";
const LIST = [
  ["Select", "V"], ["Move the canvas", "H", "or", "Space", "and drag"], ["Box, ellipse, diamond", "R", "O", "D"], ["Text", "T"], ["Arrow", "A"],
  ["Boundary: draw one, or put one round what is chosen", "F"],
  ["Edit the words", "Enter"], ["Next box, the one before", "Tab", "Shift Tab"], ["Move it, by one point", "Arrows", "Shift Arrows"], ["Add a joined box on that side", `${ALT} Shift Arrows`],
  ["Duplicate", `${MOD} D`, "or", ALT, "and drag"], ["Drag without snapping, and without joining or leaving a boundary", MOD, "and drag"], ["Line up left, centre, top, middle", `${ALT} A`, `${ALT} H`, `${ALT} W`, `${ALT} V`],
  ["Select all", `${MOD} A`], ["All of it in view, what is chosen", "Shift 1", "Shift 2"], ["To the front of its layer, to the back", "]", "["], ["Delete", "Del"], ["Undo, redo", `${MOD} Z`, `${MOD} Y`], ["Let go", "Esc"], ["This list", "?"],
];

// The list, in a dialog that is made when it is first asked for
export class KeyList {
  #dialog = null;
  show(place) {
    if (!this.#dialog) {
      const rows = LIST.flatMap(([what, ...keys]) => [make("dt", {}, what), make("dd", {}, ...keys.flatMap((key, i) => {
        if (/^(or|and drag)$/.test(key)) return [` ${key} `];
        return [i && !/^(or|and drag)$/.test(keys[i - 1]) ? ", " : "", ...key.split(" ").flatMap((part, j) => [j ? " " : "", make("kbd", {}, part)])];
      }))]);
      const done = make("ui-dialog-close", {}, make("button", { type: "button", className: "tool boxed primary" }, "Done"));
      const content = make("ui-dialog-content", { className: "keys flow-keys", hidden: true }, make("ui-dialog-title", {}, "Keys on the picture"), make("dl", {}, ...rows), make("div", { className: "row" }, done));
      this.#dialog = make("ui-dialog", {}, make("ui-dialog-backdrop", { hidden: true }), content);
      place.append(this.#dialog);
    }
    customElements.whenDefined("ui-dialog").then(() => { this.#dialog.open = true; });
  }
  remove() { this.#dialog?.remove(); }
}
