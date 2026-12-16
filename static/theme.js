// The stored theme, shared by the writer and the lessons page. The key is
// vw_theme and a value of "system" (or none) means "Match the system".
export const THEMES = ["system", "light", "sepia", "dark", "night", "rose", "green", "amber", "wordperfect", "turbo", "mac", "norton"];

// Themes that were cut, each to the one of Light or Dark nearest in brightness.
const RETIRED = { nord: "dark", gruvbox: "dark", forest: "dark", solarized: "light" };

export function storedTheme() {
  let v = null;
  try { v = localStorage.getItem("vw_theme"); } catch { /* private mode: default */ }
  if (v in RETIRED) {
    v = RETIRED[v];
    try { localStorage.setItem("vw_theme", v); } catch { /* the mapping still applies for this load */ }
  }
  return THEMES.includes(v) ? v : "system";
}
