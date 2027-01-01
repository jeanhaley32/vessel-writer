// The page on a phone, and on a tablet held upright, where there is no room for panes side by side (small.css). The list
// is a drawer over the page on both. On a phone the part beside the document is a sheet, and a bar of tabs at the bottom
// goes between the page, the list and each part; an upright tablet keeps one part beside the page. The panes themselves
// are left as they are, so a wide screen gets its own layout back. Also here: what a touch screen needs that a mouse and
// keys otherwise do, and keeping clear of the on-screen keyboard.

const PHONE = "(max-width: 760px)";      // small.css has the same two
const UPRIGHT = "(any-pointer: coarse) and (min-width: 761px) and (max-width: 1024px)";
const UPRIGHT_SIDE = "vwn_side_upright";      // whether the part beside the page is out, kept apart from the computer's panes
const PARTS = ["comments", "tickets", "figures", "room", "chat", "terminal"];      // as the tabs stand, after the list's
const LIST_PX = 240, SIDE_PX = 360;      // next.html's default sizes of the two panes
const KEYBOARD_PX = 120;      // less than this gone from the height is a browser's own bar

const $ = (selector) => document.querySelector(selector);
const overlay = () => !!document.querySelector('[data-slot$="-content"][data-open]');
const FIELDS = "textarea, input:not([type=checkbox], [type=radio], [type=button], [type=submit]), [contenteditable=true]";
const typing = () => !!document.activeElement?.matches(FIELDS);

function make(tag, props = {}, ...children) {
  const el = Object.assign(document.createElement(tag), props);
  el.append(...children);
  return el;
}

function icon(id, className = "") {
  const holder = document.createElement("template");
  holder.innerHTML = `<svg class="i ${className}" aria-hidden="true"><use href="#i-${id}"/></svg>`;
  return holder.content.firstChild;
}

export class SmallScreen {
  #list; #beside; #side; #panes; #comments; #assistant; #notice; #onChange; #onAway;
  #phone = matchMedia(PHONE); #upright = matchMedia(UPRIGHT);
  #tabs = new Map();      // part → its tab; "documents" is the list's
  #bar; #head; #mode = null;      // "phone", "upright" or null on a wide screen

  // `list` and `beside` are the SlidingPanes of the document list and of the side pane (null where there is no side pane),
  // `side` the SidePane, its parts already added. `onChange()` runs when the screen is turned or resized
  // to another layout, `onAway()` whenever a document is to be in front, on any screen.
  constructor({ list, beside, side, panes, comments, assistant, notice, onChange = () => {}, onAway = () => {} }) {
    this.#list = list; this.#beside = beside; this.#side = side; this.#panes = panes; this.#comments = comments;
    this.#assistant = assistant || "Assistant"; this.#notice = notice; this.#onChange = onChange; this.#onAway = onAway;
    this.#buildTabs();
    this.#buildSheet();
    this.#buildMenu();
    this.#buildCommentButton();
    this.#watch();
    for (const query of [this.#phone, this.#upright]) query.addEventListener("change", () => { this.#apply(); this.#onChange(); });
    this.#apply();
  }

  // Whether the list or a sheet is over the page: the phone's layout.
  get covered() { return this.#mode === "phone" && (this.#list.out || !!this.#beside?.out); }

  // Whether the chat is a sheet over the page: the phone's layout, with the chat up.
  get chatInFront() { return this.#mode === "phone" && !!this.#beside?.out && this.#side.shows("chat"); }

  // Back to the page: a document was chosen.
  away() {
    this.#onAway();
    if (!this.#mode) return;
    this.#list.show(false);
    if (this.#mode === "phone") this.#beside?.show(false);
  }

  #apply() {
    const mode = this.#phone.matches ? "phone" : this.#upright.matches ? "upright" : null, was = this.#mode;
    if (mode === was) return;
    this.#mode = mode;
    const keptOut = localStorage.getItem(UPRIGHT_SIDE) !== "0";      // read first: holding the pane puts it away
    if (!mode) this.#sizePanes();
    this.#list.hold(!!mode);
    this.#beside?.hold(!!mode);
    if (mode) this.#list.show(false);
    if (mode) this.#beside?.show(mode === "upright" && keptOut);
    const menu = $("#view ui-menu-trigger > button");
    if (mode === "phone") menu.setAttribute("aria-label", "Menu"); else menu.removeAttribute("aria-label");
    this.#render();
  }

  // Panes that were first laid out on a small screen, where they are not on show, got equal shares.
  #sizePanes() {
    const layout = this.#panes.api.getLayout();
    if (layout.length < 2 || layout.some((share) => Math.abs(share - layout[0]) > 0.01)) return;
    const of = (px) => (px / innerWidth) * 100;
    this.#panes.api.setLayout(layout.length === 3 ? [of(LIST_PX), 100 - of(LIST_PX + SIDE_PX), of(SIDE_PX)] : [of(LIST_PX), 100 - of(LIST_PX)]);
  }

  // ---- the tab bar, and the scrim behind the list's drawer ----
  #buildTabs() {
    this.#bar = make("nav", { className: "tabbar", ariaLabel: "Sections" });
    const tab = (name, iconId, label, run) => {
      const unread = make("i", { className: "unread", hidden: true });
      const button = make("button", { type: "button", onclick: run }, icon(iconId), make("span", { textContent: label }), unread);
      button.dataset.tab = name;
      this.#tabs.set(name, button);
      this.#bar.append(button);
    };
    // the list's tab goes back to the page from a sheet, and from the page opens or closes the drawer
    tab("documents", "doc", "Documents", () => { if (this.#beside?.out) this.#side.hide(); else this.#list.show(!this.#list.out); });
    const icons = { comments: "note", tickets: "inbox", figures: "figure", chat: "chat", room: "room", terminal: "term" };
    const labels = { comments: "Comments", tickets: "Tickets", figures: "Figures", chat: this.#assistant, room: "Room", terminal: "Terminal" };
    for (const name of PARTS) {
      const top = this.#top(name);
      const press = () => { if (this.#side.shows(name)) this.#side.hide(); else this.#side.show(name, false); };
      if (top) tab(name, icons[name], labels[name], press);      // the room's may come later
    }
    const scrim = make("button", { type: "button", className: "scrim", tabIndex: -1, ariaLabel: "Close the document list" });
    scrim.onclick = () => this.#list.show(false);
    document.body.append(scrim, this.#bar);
  }

  // The chat is with somebody else.
  talkingWith(name) {
    this.#assistant = name;
    const label = this.#tabs.get("chat")?.querySelector("span");
    if (label) { label.textContent = name; this.#render(); }
  }

  #top(name) { return $(`.top [data-part="${name}"]`); }

  // The tabs say what the top bar's buttons say: which part is on show, and which has news.
  #render() {
    let sheet = "";
    for (const [name, tab] of this.#tabs) {
      if (name === "documents") continue;
      const top = this.#top(name), shown = top.getAttribute("aria-pressed") === "true";
      if (shown) sheet = name;
      tab.hidden = top.hidden;
      tab.setAttribute("aria-pressed", String(shown));
      tab.querySelector(".unread").hidden = top.querySelector(".unread").hidden;
      const count = top.querySelector(".count");
      if (count) tab.dataset.count = count.hidden ? "" : count.textContent;
    }
    this.#tabs.get("documents").setAttribute("aria-pressed", String(!sheet));
    if (this.#head && sheet) {
      this.#head.querySelector("b").textContent = sheet === "chat" ? `Chat with ${this.#assistant}` : sheet === "comments" ? "Comments"
        : sheet === "tickets" ? "Tickets" : sheet === "figures" ? "Figures" : sheet === "room" ? "Room" : "Terminal";
    }
  }

  // ---- the sheet and the drawer ----
  #buildSheet() {
    if (!this.#beside) return;
    const close = make("button", { type: "button", className: "tool", textContent: "Close", onclick: () => this.#side.hide() });
    this.#head = make("div", { className: "sheet-head" }, make("b"), close);
    $("#drawer-right").prepend(this.#head);
  }

  #watch() {
    new MutationObserver(() => this.#render()).observe($(".top"), { subtree: true, childList: true, characterData: true, attributes: true,
      attributeFilter: ["hidden", "aria-pressed"] });
    const let_go = (drawer) => { if (drawer.contains(document.activeElement)) document.activeElement.blur(); };      // the keyboard goes with it
    // On a phone there is one thing over the page at a time.
    this.#list.addEventListener("change", () => {
      if (!this.#mode) return;
      if (!this.#list.out) let_go($("#drawer"));
      else if (this.#mode === "phone") this.#beside?.show(false);
    });
    this.#beside?.addEventListener("change", () => {
      if (!this.#mode) return;
      if (this.#mode === "upright") localStorage.setItem(UPRIGHT_SIDE, this.#beside.out ? "1" : "0");
      if (!this.#beside.out) let_go($("#drawer-right"));
      else if (this.#mode === "phone") this.#list.show(false);
    });
    $("#tree").addEventListener("action", (e) => { if (!e.detail.value.startsWith("d:")) this.away(); });      // the document already open, too
    $("#palette ui-command").addEventListener("action", (e) => { if (e.detail.value.startsWith("open:")) this.away(); });
    // the search looks like a field, so one tap is enough to type in it
    $("#palette").addEventListener("openchangecomplete", (e) => { if (e.detail.value && this.#mode) $("#palette input").focus(); });
    // a comment's quoted words are on the page under the sheet
    $(".comments").addEventListener("click", (e) => { if (this.#mode === "phone" && e.target.closest(".threads .quote")) this.#side.hide(); });
    document.addEventListener("keydown", (e) => {
      if (e.key !== "Escape" || !this.#mode || e.defaultPrevented || overlay() || typing()) return;
      if (this.#list.out) this.#list.show(false); else if (this.#mode === "phone" && this.#beside?.out) this.#side.hide();
    });
    this.#watchKeyboard();
  }

  // Android makes the page shorter for the keyboard (next.html asks it to). iOS lays it over the page, so the page and the
  // sheets end where it starts (--kb). Either way the tab bar steps aside while it is up.
  #watchKeyboard() {
    const viewport = window.visualViewport, root = document.documentElement;
    let full = innerHeight;
    const check = () => requestAnimationFrame(() => {
      const visible = viewport?.height ?? innerHeight;
      if (!typing()) full = Math.max(innerHeight, visible);
      root.style.setProperty("--kb", Math.max(0, innerHeight - visible - (viewport?.offsetTop ?? 0)) + "px");
      document.body.classList.toggle("kb-open", !!this.#mode && typing() && full - visible > KEYBOARD_PX);
    });
    viewport?.addEventListener("resize", check);
    viewport?.addEventListener("scroll", check);
    for (const event of ["resize", "focusin", "focusout"]) addEventListener(event, check);
  }

  // ---- what the menu takes over from a phone's top bar ----
  #buildMenu() {
    const menu = $("#view"), appearance = $("#appearance"), trigger = menu.querySelector("ui-menu-trigger > button");
    trigger.prepend(icon("dots", "only-phone"));
    const item = (value, textContent) => Object.assign(make("ui-menu-item", { className: "only-phone", textContent }), { value });
    const items = [item("small:appearance", "Appearance…"), item("small:tools", "Tools and Lessons"), item("small:classic", $("#classic").textContent)];
    for (const el of items) el.setAttribute("value", el.value);
    menu.querySelector("ui-menu-content").append(...items);
    let next = false;      // the second menu opens once the first has closed
    menu.addEventListener("action", (e) => {
      if (e.detail.value === "small:appearance") next = true;
      if (e.detail.value === "small:classic") $("#classic").click();
      if (e.detail.value === "small:tools") $("#tools-btn").click();
    });
    menu.addEventListener("openchangecomplete", (e) => {
      if (e.detail.value || !next) return;
      next = false;
      appearance.api.open({ anchor: trigger });
    });
  }

  // A long press brings no menu on iOS, and there are no keys: the page's own bar takes a comment on what is selected.
  #buildCommentButton() {
    const about = { type: "button", className: "tool touch-comment", title: "Comment on the selected text", ariaLabel: "Comment" };
    const button = make("button", about, icon("note"));
    button.onpointerdown = (e) => e.preventDefault();      // the selection stays
    button.onclick = () => {
      const selected = this.#comments.selected();
      if (selected) this.#comments.compose(selected); else this.#notice("Select some text first, then comment on it.");
    };
    $(".page-tools").prepend(button);
  }
}
