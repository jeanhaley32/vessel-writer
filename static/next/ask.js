// Asking for a line or two of text in a dialog: a name, a web address. Resolves with what was entered, or null.
export function asker(dialog) {
  const form = dialog.querySelector("form"), fields = dialog.querySelector(".fields");
  let answer = null, optional = false;
  const done = (values) => { const tell = answer; answer = null; tell?.(values); };
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const values = [...fields.querySelectorAll("input")].map((input) => input.value.trim());
    if (!values[0] && !optional) return;
    done(values);
    dialog.open = false;
  });
  dialog.addEventListener("openchange", (e) => { if (!e.detail.value) done(null); });

  // { title, hint, action, fields: [{ label, value }] } → the fields' values, the first of which may not be empty unless `optional`
  return function ask({ title, hint = "", action, fields: wanted, optional: mayBeEmpty = false }) {
    done(null);
    optional = mayBeEmpty;
    dialog.querySelector("ui-dialog-title").textContent = title;
    dialog.querySelector(".hint").textContent = hint;
    dialog.querySelector("[type=submit]").textContent = action;
    fields.replaceChildren(...wanted.map(({ label, value = "" }) => Object.assign(document.createElement("input"), {
      value, placeholder: label, ariaLabel: label, autocomplete: "off", spellcheck: false, maxLength: 2000 })));
    dialog.open = true;
    requestAnimationFrame(() => {      // the dialog focuses and selects it as it opens; again would select what is typed by now
      const [first] = fields.children;
      if (!fields.contains(document.activeElement)) { first.focus(); first.select(); }
    });
    return new Promise((resolve) => { answer = resolve; });
  };
}

// Choosing one of a list in a dialog. Resolves with the value picked, or null.
export function chooser(dialog) {
  const list = dialog.querySelector(".choices");
  let answer = null;
  const done = (value) => { const tell = answer; answer = null; tell?.(value); };
  dialog.addEventListener("openchange", (e) => { if (!e.detail.value) done(null); });

  // { title, choices: [{ value, label }], none } → a value; `none` is said where there is nothing to choose
  return function choose({ title, choices, none }) {
    done(null);
    dialog.querySelector("ui-dialog-title").textContent = title;
    list.replaceChildren(...choices.map(({ value, label }) => {
      const button = Object.assign(document.createElement("button"), { type: "button", textContent: label });
      button.onclick = () => { done(value); dialog.open = false; };
      return button;
    }));
    if (!choices.length) list.textContent = none;
    dialog.open = true;
    requestAnimationFrame(() => list.querySelector("button")?.focus());
    return new Promise((resolve) => { answer = resolve; });
  };
}
