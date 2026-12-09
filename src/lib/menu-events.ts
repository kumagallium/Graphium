// Tauri メニューバーからのイベントをフロントエンドで処理する
// Rust 側の menu-action イベントを listen し、対応する UI 操作を実行

import { isTauri } from "./platform";

type MenuAction = "new-note" | "new-memo" | "new-memo-hotkey" | "voice-writing" | "export-pdf" | "export-prov" | "toggle-graph" | "toggle-chat" | "about" | "release-notes" | "restart-backend" | "ask-how-to" | "open-manual" | "send-feedback";

// コールバック登録用レジストリ
const handlers = new Map<MenuAction, () => void>();

/** メニューアクションのハンドラを登録 */
export function onMenuAction(action: MenuAction, handler: () => void): () => void {
  handlers.set(action, handler);
  return () => handlers.delete(action);
}

// 登録済みのハンドラより先に受け取る口（設定でキーを決めている間だけ使う）
const interceptors = new Map<MenuAction, () => void>();

/** 解除するまで、このアクションを登録済みのハンドラの代わりに受け取る */
export function interceptMenuAction(action: MenuAction, handler: () => void): () => void {
  interceptors.set(action, handler);
  return () => {
    if (interceptors.get(action) === handler) interceptors.delete(action);
  };
}

/** メニューアクションを配る */
export function dispatchMenuAction(action: MenuAction): void {
  const handler = interceptors.get(action) ?? handlers.get(action);
  if (handler) {
    handler();
  } else {
    console.log(`[menu] Unhandled action: ${action}`);
  }
}

/** Tauri メニューイベントのリスナーを開始 */
export async function initMenuListener(): Promise<void> {
  if (!isTauri()) return;

  const { listen } = await import("@tauri-apps/api/event");
  await listen<string>("menu-action", (event) => {
    dispatchMenuAction(event.payload as MenuAction);
  });
}
