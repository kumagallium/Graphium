// 書きかけのメモ。保存できたと分かるまで、窓を閉じてもアプリを終えても残す。
//
// id は 1 つの書きかけにつき 1 つ。返事が届かず送り直しても、メインは同じ id を
// 二重に保存しない（main-bridge.ts）。

const KEY = "graphium-quick-memo-draft";

export type QuickMemoDraft = { id: string; text: string };

export function newDraft(text = ""): QuickMemoDraft {
  return { id: crypto.randomUUID(), text };
}

export function loadDraft(): QuickMemoDraft {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? "null") as Partial<QuickMemoDraft> | null;
    if (v && typeof v.id === "string" && v.id && typeof v.text === "string" && v.text) {
      return { id: v.id, text: v.text };
    }
  } catch {
    /* 読めなければ新しく始める */
  }
  return newDraft();
}

export function saveDraft(draft: QuickMemoDraft): void {
  try {
    if (draft.text) localStorage.setItem(KEY, JSON.stringify(draft));
    else localStorage.removeItem(KEY);
  } catch {
    /* 覚えられなくても、窓が開いている間の入力は残る */
  }
}
