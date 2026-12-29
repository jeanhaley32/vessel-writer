// The "New piece" form (next.html, #piece): a name, a shape, a colour and what it means in the key.
const SHAPES = { rect: "Rectangle", pill: "Pill", diamond: "Diamond", circle: "Circle", ellipse: "Ellipse", hex: "Hexagon",
  io: "Parallelogram", db: "Cylinder", house: "House", chevron: "Chevron" };

// { name, shape, colour, meaning } for a kit of that name, or null when it was closed.
export function pieceForm(dialog) {
  const form = dialog.querySelector("form");
  let answer = null;
  const done = (piece) => { const tell = answer; answer = null; tell?.(piece); };
  form.elements.shape.replaceChildren(...Object.entries(SHAPES).map(([value, label]) => new Option(label, value)));
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const { piece, shape, colour, meaning } = form.elements, name = piece.value.trim();
    if (!name) return;
    done({ name, shape: shape.value, colour: Number(colour.value), meaning: meaning.value.trim() });
    dialog.open = false;
  });
  dialog.addEventListener("openchange", (e) => { if (!e.detail.value) done(null); });

  return function ask(kit) {
    done(null);
    form.reset();
    dialog.querySelector(".hint").textContent = `For the ${kit} kit. A piece with its own drawing is written in the kit's text.`;
    dialog.open = true;
    requestAnimationFrame(() => form.elements.piece.focus());
    return new Promise((resolve) => { answer = resolve; });
  };
}
