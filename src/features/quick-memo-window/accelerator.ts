// OS 全体のショートカットの組み合わせ。検査の正は Rust（quick_memo.rs の normalize_accelerator）で、
// ここは押されたキーを Rust の書式に直すことと、表示だけを受け持つ。

import { isMacLike } from "../../lib/shortcut-label";
import { ownGet } from "../../lib/own-table";

type KeyInput = Pick<KeyboardEvent, "code" | "ctrlKey" | "altKey" | "shiftKey" | "metaKey">;

const MODIFIER_CODE = /^(Control|Alt|Shift|Meta|OS)(Left|Right)?$/;

/** 押されたキーを `Control+Shift+KeyJ` の形にする。修飾キーだけのときは null */
export function acceleratorFromEvent(e: KeyInput): string | null {
  if (!e.code || MODIFIER_CODE.test(e.code)) return null;
  const mods = [
    e.ctrlKey && "Control",
    e.altKey && "Alt",
    e.shiftKey && "Shift",
    e.metaKey && "Super",
  ].filter(Boolean);
  return [...mods, e.code].join("+");
}

/**
 * オンにしたときに入れるキー。アプリの中のクイックメモ（⌘⇧M / Ctrl+Shift+M）と同じ M で、
 * 近い位置の修飾キーで押せるもの。⌘⇧M そのものは Teams のミュートなどと重なるので、選んだ人だけにする
 */
export function suggestedAccelerator(mac: boolean = isMacLike()): string {
  return mac ? "Control+Shift+KeyM" : "Alt+Shift+KeyM";
}

/** アプリの中のクイックメモと同じキー */
export function inAppAccelerator(mac: boolean = isMacLike()): string {
  return mac ? "Shift+Super+KeyM" : "Control+Shift+KeyM";
}

const MAC: Record<string, string> = { Control: "⌃", Alt: "⌥", Shift: "⇧", Super: "⌘" };
const PC: Record<string, string> = { Control: "Ctrl", Alt: "Alt", Shift: "Shift", Super: "Win" };

/** 表示（mac: ⌃⇧J / それ以外: Ctrl+Shift+J） */
export function formatAccelerator(accelerator: string, mac: boolean = isMacLike()): string {
  return accelerator
    .split("+")
    .map((p) => ownGet((mac ? MAC : PC), p) ?? p.replace(/^(Key|Digit)/, ""))
    .join(mac ? "" : "+");
}
