// 明暗のテーマ。設定の値（"" = 明るい / "dark" / "system"）を解決して html に反映し、
// CSS では追えない描画（Cytoscape など canvas のもの）へ切り替わりを知らせる。

export type ThemeSetting = "" | "dark" | "system";
export const THEME_SETTINGS: readonly ThemeSetting[] = ["", "system", "dark"] as const;

const DARK_QUERY = "(prefers-color-scheme: dark)";
const listeners = new Set<() => void>();
/** 「端末に合わせる」の間だけ持つ、OS の切り替えの購読の解除 */
let stopFollowing: (() => void) | null = null;

function setDark(dark: boolean): void {
  const root = document.documentElement;
  if (isDarkTheme() === dark) return;
  // data-theme は app.css の色の変数、.dark は Tailwind の dark: と BlockNote の規則が見る
  if (dark) root.setAttribute("data-theme", "dark");
  else root.removeAttribute("data-theme");
  root.classList.toggle("dark", dark);
  for (const fn of [...listeners]) fn();
}

/** いま暗い表示か */
export function isDarkTheme(): boolean {
  return typeof document !== "undefined" && document.documentElement.classList.contains("dark");
}

/** 設定の値を画面に反映する。"system" の間は OS の切り替えにも追従する */
export function applyTheme(setting: ThemeSetting): void {
  if (typeof document === "undefined") return;
  stopFollowing?.();
  stopFollowing = null;
  if (setting !== "system" || typeof window.matchMedia !== "function") {
    setDark(setting === "dark");
    return;
  }
  const mq = window.matchMedia(DARK_QUERY);
  const onChange = () => setDark(mq.matches);
  mq.addEventListener("change", onChange);
  stopFollowing = () => mq.removeEventListener("change", onChange);
  onChange();
}

/** 明暗が切り替わったときに呼ぶ。戻り値で解除する */
export function subscribeTheme(fn: () => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}
