// Copy, on a block of code: in a document's rendered view, an open book, the chat and the comments. One button for the page,
// which goes to the block the pointer is on (or a finger touched) and stands in its corner, so nothing is added to the text.
const BLOCKS = ".rendered pre, .reply pre";
const SAID_MS = 1500, IN = 6;

const scrolls = (el) => { for (let at = el.parentElement; at; at = at.parentElement) if (/auto|scroll/.test(getComputedStyle(at).overflowY)) return at; return document.documentElement; };

// The clipboard proper needs a secure address, which a tailnet name over plain HTTP is not; a copy event works anywhere.
export async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch { /* not allowed, or not there */ }
  let done = false;
  const put = (e) => { e.clipboardData.setData("text/plain", text); e.preventDefault(); e.stopImmediatePropagation(); done = true; };
  document.addEventListener("copy", put, { once: true, capture: true });
  document.execCommand("copy");
  document.removeEventListener("copy", put, true);
  return done;
}

export function setUpCopyCode(notice) {
  const button = Object.assign(document.createElement("button"), { type: "button", className: "copy-code", textContent: "Copy", hidden: true });
  let block = null, timer = null;
  const hide = () => { block = null; button.hidden = true; };
  const place = () => {
    if (!block) return;
    const box = block.getBoundingClientRect(), within = scrolls(block).getBoundingClientRect(), top = Math.max(box.top, within.top, 0);
    if (!block.isConnected || !box.width || top > box.bottom - button.offsetHeight - IN || top > Math.min(within.bottom, innerHeight)) { hide(); return; }
    Object.assign(button.style, { top: top + IN + "px", left: Math.min(box.right, within.right) - button.offsetWidth - IN + "px" });
  };
  const show = (pre) => {
    if (pre !== block) { clearTimeout(timer); button.textContent = "Copy"; }
    block = pre;
    button.hidden = false;
    place();
  };
  document.addEventListener("pointerover", (e) => {
    if (e.target === button) return;
    const pre = e.target.closest?.(BLOCKS);
    if (pre?.textContent.trim()) show(pre); else if (block) hide();
  }, { passive: true });
  document.addEventListener("scroll", place, { capture: true, passive: true });
  window.addEventListener("resize", place);
  button.onmousedown = (e) => e.preventDefault();      // the focus, and what is selected, stay
  button.onclick = async () => {
    const text = (block?.querySelector("code") ?? block)?.textContent.replace(/\n$/, "");
    if (text === undefined) return;
    if (!await copyText(text)) { notice("The browser did not let it be copied."); return; }
    button.textContent = "Copied";
    clearTimeout(timer);
    timer = setTimeout(() => { button.textContent = "Copy"; place(); }, SAID_MS);
    place();
  };
  document.body.append(button);
}
