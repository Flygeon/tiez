export type ThemePreference = "light" | "dark" | "system";

const STORAGE_KEY = "tiez:theme";

function prefersDark(): boolean {
  try {
    return window.matchMedia("(prefers-color-scheme: dark)").matches;
  } catch {
    return false;
  }
}

export function getThemePreference(): ThemePreference {
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY);
    if (saved === "light" || saved === "dark" || saved === "system") return saved;
  } catch {
    // 隐私模式下忽略读取失败
  }
  return "system";
}

export function applyTheme(pref: ThemePreference): void {
  const isDark = pref === "dark" || (pref === "system" && prefersDark());
  document.documentElement.classList.toggle("dark", isDark);
}

export function setThemePreference(pref: ThemePreference): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, pref);
  } catch {
    // 隐私模式下仅本次会话生效
  }
  applyTheme(pref);
}

export function initTheme(): void {
  const params = new URLSearchParams(window.location.search);
  const queryTheme = params.get("theme");
  if (queryTheme === "dark" || queryTheme === "light") {
    applyTheme(queryTheme);
    return;
  }
  applyTheme(getThemePreference());
}
