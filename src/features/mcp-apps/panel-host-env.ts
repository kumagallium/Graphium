// 画面（MCP Apps）に渡す端末の情報（hostContext の platform・deviceCapabilities・timeZone）。
// 値を決める部分は純粋な関数。読む部分は端末の API を呼ぶだけ。userAgent・safeAreaInsets は渡さない。

import { getInProcessBackend } from "../../lib/in-process-backend";
import { isTauri } from "../../lib/platform";

export type PanelPlatform = "web" | "desktop" | "mobile";

/** Tauri の iOS（バックエンドが同じプロセスで動く）は mobile、それ以外の Tauri は desktop、ブラウザは web */
export function panelPlatformOf(env: { tauri: boolean; inProcess: boolean }): PanelPlatform {
  if (!env.tauri) return "web";
  return env.inProcess ? "mobile" : "desktop";
}

export type PanelHostEnv = {
  platform: PanelPlatform;
  deviceCapabilities: { touch: boolean; hover: boolean };
  timeZone?: string;
};

/** 端末の入力から hostContext に足す値を作る（touch は粗いポインタか接触点、hover は hover できるポインタ） */
export function panelHostEnvOf(input: {
  tauri: boolean;
  inProcess: boolean;
  coarsePointer: boolean;
  maxTouchPoints: number;
  hover: boolean;
  timeZone?: string;
}): PanelHostEnv {
  return {
    platform: panelPlatformOf(input),
    deviceCapabilities: { touch: input.coarsePointer || input.maxTouchPoints > 0, hover: input.hover },
    ...(input.timeZone ? { timeZone: input.timeZone } : {}),
  };
}

function matches(query: string): boolean {
  try {
    return typeof matchMedia === "function" && matchMedia(query).matches;
  } catch {
    return false;
  }
}

/** いまの端末の値 */
export function currentPanelHostEnv(): PanelHostEnv {
  let timeZone: string | undefined;
  try {
    timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  } catch {
    // タイムゾーンが取れない環境では渡さない
  }
  return panelHostEnvOf({
    tauri: isTauri(),
    inProcess: getInProcessBackend() !== null,
    coarsePointer: matches("(pointer: coarse)"),
    maxTouchPoints: typeof navigator !== "undefined" ? navigator.maxTouchPoints || 0 : 0,
    hover: matches("(hover: hover)"),
    timeZone,
  });
}
