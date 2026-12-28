// The "sees your edits" switch. It shows what the server said (listening.js): a press asks for a change and moves nothing.
export class ListeningSwitch {
  constructor(root, listening, { assistant }) {
    const toggle = root.querySelector("ui-switch"), said = root.querySelector("b");
    root.querySelector(".who").textContent = `${assistant} sees your edits:`;

    const show = () => {
      const state = listening.state, on = !!state?.listening;
      root.hidden = !listening.offered;
      root.dataset.state = !state ? "unknown" : on ? "listening" : "solitude";
      root.toggleAttribute("data-error", on && !!state.last_error);
      said.textContent = !state ? "Unknown" : on ? "On" : "Off";
      toggle.checked = on;
      toggle.setAttribute("aria-busy", String(listening.setting));
      root.title = !state ? `Could not reach the writer to ask whether ${assistant} is listening.`
        : on ? `${assistant} is listening: saves go as diffs (${state.sent} sent${state.last_error ? `, last: ${state.last_error}` : ""}). Click for solitude.`
        : `Solitude: ${assistant} sees nothing you write. Click to let it listen.`;
    };

    toggle.addEventListener("checkedchange", (e) => {
      e.preventDefault();
      listening.set(!listening.state?.listening);
    });
    listening.addEventListener("change", show);
    show();
    listening.start();
  }
}
