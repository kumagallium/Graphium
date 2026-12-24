// スラッシュメニューで入れた直後のブロックを、入力欄を開いた状態で出すための印
//
// 図・HTML の画面のブロックは、ふだんは表示（図・コード）で、「編集」で入力欄を開く。
// 空のまま入れたブロックで表示から始めると、書くために一手余計にかかるので、
// 挿入する側が id を先に決めて印を付けてから入れ、描画側は最初の描画で印を見て入力欄から始める
// （挿入の中で最初の描画が走るので、入れたあとに印を付けると間に合わない）。
//
// 挿入の直後、BlockNote はブロックの描画を作り直すことがあり、スラッシュメニューが閉じるときに
// エディタへフォーカスを戻す。そのため印は短い時間だけ残し（作り直しでも同じ答えになる）、
// フォーカスは挿入した側から、そのブロックの入力欄を探して数回移し直す。
// ノートを開き直したときは印が無いので、表示から始まる。

const pending = new Set<string>();

/** 印を残す時間（ms）。挿入直後の描画の作り直しを覆う長さ */
const MARK_TTL_MS = 1000;

/** フォーカスを移し直す時機（ms） */
const FOCUS_RETRY_MS = [0, 80, 250, 500];

/** 挿入した直後のブロックに印を付け、入力欄へフォーカスを移す */
export function markOpenOnInsert(blockId: string | undefined): void {
  if (!blockId) return;
  pending.add(blockId);
  if (typeof window === "undefined") return;
  window.setTimeout(() => pending.delete(blockId), MARK_TTL_MS);
  for (const ms of FOCUS_RETRY_MS) {
    window.setTimeout(() => focusBlockTextarea(blockId), ms);
  }
}

/** 挿入前に印を付けるための新しいブロック id */
export function newBlockId(): string {
  return globalThis.crypto?.randomUUID?.() ?? `blk-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

/** 入れた直後のブロックか */
export function isOpenOnInsert(blockId: string): boolean {
  return pending.has(blockId);
}

// 計算の式の欄は textarea でなく CodeMirror の編集領域
function focusBlockTextarea(blockId: string): void {
  const escaped = typeof CSS !== "undefined" && CSS.escape ? CSS.escape(blockId) : blockId;
  const el = document.querySelector<HTMLElement>(`[data-id="${escaped}"] :is(textarea, [data-calc-source])`);
  if (el && document.activeElement !== el) el.focus();
}
