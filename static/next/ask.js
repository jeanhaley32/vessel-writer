// Asking for a line or two of text in a dialog: a name, a web address. Resolves with what was entered, or null.
export function asker(dialog) {
  const form = dialog.querySelector("form"), fields = dialog.querySelector(".fields");
  let answer = null;
  const done = (values) => { const tell = answer; answer = null; tell?.(values); };
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const values = [...fields.querySelectorAll("input")].map((input) => input.value.trim());
    if (!values[0]) return;
    done(values);
    dialog.open = false;
  });
  dialog.addEventListener("openchange", (e) => { if (!e.detail.value) done(null); });

  // { title, hint, action, fields: [{ label, value }] } → the fields' values, the first of which may not be empty
  return function ask({ title, hint = "", action, fields: wanted }) {
    done(null);
    dialog.querySelector("ui-dialog-title").textContent = title;
    dialog.querySelector(".hint").textContent = hint;
    dialog.querySelector("[type=submit]").textContent = action;
    fields.replaceChildren(...wanted.map(({ label, value = "" }) => Object.assign(document.createElement("input"), {
      value, placeholder: label, ariaLabel: label, autocomplete: "off", spellcheck: false, maxLength: 2000 })));
    dialog.open = true;
    requestAnimationFrame(() => { fields.firstChild.focus(); fields.firstChild.select(); });
    return new Promise((resolve) => { answer = resolve; });
  };
}
