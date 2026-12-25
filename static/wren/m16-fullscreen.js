// Wren m16-fullscreen: the button that gives the page the whole screen, without the browser's own bars. (Full screen in the
// View menu is another thing: it hides the writer's bars and leaves the browser's.) It sits beside Appearance, in the top bar or,
// on a phone, the page bar, so it loads after m11-phone.js, which moves those buttons. An iPhone's browsers give no page the
// whole screen; there the button says how to get the same from the home screen, which the page's meta tags allow.
(() => {
  const root = document.documentElement;
  const beside = document.querySelector('[data-menu="m-appearance"]');
  if (!beside || matchMedia("(display-mode: standalone), (display-mode: fullscreen)").matches || navigator.standalone) return;      // opened from the home screen: there are no bars
  const enter = root.requestFullscreen || root.webkitRequestFullscreen, leave = document.exitFullscreen || document.webkitExitFullscreen;
  const isOn = () => !!(document.fullscreenElement || document.webkitFullscreenElement);
  const button = document.createElement("button");
  button.type = "button"; button.id = "wren-fullscreen"; button.className = "btn plain";
  button.innerHTML = '<svg class="i"><use href="#i-expand"/></svg>';
  const toast = document.getElementById("toast");
  let timer = null;
  const say = (text) => { if (!toast) return; toast.textContent = text; toast.hidden = false; clearTimeout(timer); timer = setTimeout(() => { toast.hidden = true; }, 7000); };
  const HOME = "This browser keeps its bars. To lose them, use Share, then Add to Home Screen, and open the writer from there.";
  button.addEventListener("click", async () => {
    if (!enter) return say(HOME);
    try { await (isOn() ? leave.call(document) : enter.call(root, { navigationUI: "hide" })); }
    catch (e) { say(`The browser refused full screen: ${e.message || e}`); }
  });
  const show = () => {
    const on = isOn();
    button.title = button.ariaLabel = on ? "Leave full screen" : "Full screen, without the browser's bars";
    button.setAttribute("aria-pressed", String(on));
    button.querySelector("use").setAttribute("href", on ? "#i-shrink" : "#i-expand");
  };
  for (const kind of ["fullscreenchange", "webkitfullscreenchange"]) document.addEventListener(kind, show);
  // Appearance moves between the two bars as the page narrows, and once more when it has loaded: this stays beside it.
  const place = () => { if (beside.nextElementSibling !== button) beside.after(button); };
  const moved = new MutationObserver(place);
  for (const bar of document.querySelectorAll(".topbar, #bar")) moved.observe(bar, { childList: true });
  place(); show();
})();
