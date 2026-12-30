// The owner's list of assistants (View, Assistants…): each has a name, a key of its own and an inbox (backend/personas.py). One is
// added here, and its key shown once; one can be switched off, given a new key or taken away. What it wrote keeps its name.
import { api } from "./api.js?v=n2";
import { copyText } from "./copy-code.js?v=cc2";

function make(tag, props = {}, ...children) {
  const el = Object.assign(document.createElement(tag), props);
  el.append(...children);
  return el;
}
const button = (label, run, more = "") => make("button", { type: "button", className: "tool boxed " + more, textContent: label, onclick: run });
const reason = (e) => { try { return JSON.parse(e.message).detail || e.message; } catch { return e.message; } };
const ago = (at) => {
  const minutes = Math.floor((Date.now() / 1000 - at) / 60);
  return minutes < 2 ? "here now" : minutes < 90 ? `here ${minutes} minutes ago` : minutes < 2880 ? `here ${Math.round(minutes / 60)} hours ago` : `here on ${new Date(at * 1000).toLocaleDateString([], { month: "short", day: "numeric" })}`;
};

export class Assistants {
  #dialog; #list; #key; #form; #says; #sure = null;      // the one whose removal was asked for once

  constructor(dialog, { stream }) {
    this.#dialog = dialog;
    this.#list = dialog.querySelector(".people"); this.#key = dialog.querySelector(".new-key"); this.#says = dialog.querySelector("[role=alert]");
    this.#form = dialog.querySelector("form");
    this.#form.addEventListener("submit", (e) => { e.preventDefault(); this.#add(); });
    dialog.addEventListener("openchange", (e) => { if (!e.detail.value) this.#key.replaceChildren(); });      // a key is not left lying in the page
    stream.addEventListener("stream", ({ detail }) => { if (detail.type === "personas" && dialog.open) this.#draw(); });
  }

  open() { this.#says.textContent = ""; this.#sure = null; this.#dialog.open = true; this.#draw(); }

  async #try(work) {
    this.#says.textContent = "";
    try { await work(); } catch (e) { this.#says.textContent = reason(e); }
    await this.#draw();
  }

  async #add() {
    const [name, about] = this.#form.querySelectorAll("input");
    if (!name.value.trim()) return;
    await this.#try(async () => {
      const { persona, key } = await api("POST", "api/personas", { name: name.value, about: about.value });
      name.value = about.value = "";
      this.#show(persona, key);
    });
  }

  #show(persona, key) {
    const copied = button("Copy", async () => { copied.textContent = await copyText(key) ? "Copied" : "Select it and copy"; }, "primary");
    this.#key.replaceChildren(make("p", {}, make("b", { textContent: persona.name }), "’s key. It is shown this once: put it in a file only that assistant reads, and start its writer-mcp with ", make("code", { textContent: "-key-file" }), " and that file."),
      make("div", { className: "row" }, make("code", { className: "key", textContent: key }), copied));
  }

  async #draw() {
    let people;
    try { ({ personas: people } = await api("GET", "api/personas")); } catch (e) { this.#says.textContent = reason(e); return; }
    this.#list.replaceChildren(...people.map((p) => this.#row(p)));
    if (!people.length) this.#list.append(make("p", { className: "none", textContent: "None yet. The assistant you talk to in the chat is always there, and needs no key." }));
  }

  #row(p) {
    const change = (body) => () => this.#try(async () => { const { key } = await api("POST", "api/personas/" + p.id, body); if (key) this.#show(p, key); });
    const waiting = p.waiting ? ` · ${p.waiting} waiting for an answer` : "", state = p.off ? "switched off" : p.seen ? ago(p.seen) : "has not signed in yet";
    const sure = this.#sure === p.id;
    return make("div", { className: "person" + (p.off ? " off" : "") },
      make("div", { className: "who" }, make("b", { textContent: p.name }), make("span", { textContent: state + waiting }), ...(p.about ? [make("p", { textContent: p.about })] : [])),
      make("div", { className: "do" }, button(p.off ? "Switch on" : "Switch off", change({ off: !p.off })), button("New key", change({ new_key: true })),
        button(sure ? "Yes, remove" : "Remove", () => {
          if (!sure) { this.#sure = p.id; this.#draw(); return; }
          this.#sure = null;
          this.#try(() => api("DELETE", "api/personas/" + p.id));
        }, sure ? "danger" : "")));
  }
}
