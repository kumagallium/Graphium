// 紙の書き込みを、並び（outline）の行のすぐ下へ段落として入れる
// 足し方は voice-routing の apply-records と同じ（plain な paragraph・1 回の取り消し・入れる直前に探す）

import { findBlockById } from "../voice-routing/apply-records";
import type { PaperPlaceLine } from "./outline";

export type PlaceItem = { place: number; text: string; recordId: string };

let seq = 0;
function newBlockId(): string {
  const uuid = globalThis.crypto?.randomUUID?.();
  return uuid ?? `paper-notes-${Date.now().toString(36)}-${seq++}`;
}

/** 文字が無く、リンクやメンションなど文字以外の要素もない段落（apply-records と同じ判定） */
function isEmptyParagraph(b: any): boolean {
  return (
    b?.type === "paragraph" &&
    !(b.content ?? []).some((c: any) => (c?.type === "text" ? typeof c.text === "string" && c.text.trim() !== "" : true))
  );
}

/**
 * place の行のすぐ下へ、渡された順に段落を足す。
 * - 0 は本文の先頭（最初のトップレベルブロックの前。本文が空ならそのまま足す）
 * - block の行はそのブロックの後ろ / stepStart はステップの中の先頭 / stepEnd はステップの外のすぐ下
 * - ステップの子が空の段落 1 つだけで、place がその段落か見出しなら、足さずにその段落を置き換える（1 回だけ）
 * - 同じ place に複数あるときは、直前に足したブロックの後ろに続ける
 * - 対象のブロックが入れる直前に見つからなければ missing に数える
 * - editor に transact があれば全体を 1 回の取り消しにまとめる
 */
export function insertPaperNotes(
  editor: any,
  outline: PaperPlaceLine[],
  items: PlaceItem[],
): { inserted: number; missing: number; insertedBlocks: { id: string; recordId: string }[] } {
  const insertedBlocks: { id: string; recordId: string }[] = [];
  if (!editor) return { inserted: 0, missing: items.length, insertedBlocks };
  let missing = 0;
  // place ごとの「直前に足したブロック」。transact 中は document が追随しないことがあるので自分で持つ
  const lastAdded = new Map<number, string>();
  // 空の段落を置き換え済みの場所（段落の id）。置き換えは 1 回だけ
  const replaced = new Set<string>();

  const insertOne = (item: PlaceItem): string | null => {
    const content = [{ type: "text", text: item.text, styles: {} }];
    const after = lastAdded.get(item.place);
    if (after) {
      const id = newBlockId();
      editor.insertBlocks([{ id, type: "paragraph", content }], after, "after");
      return id;
    }
    const doc: any[] = editor.document ?? [];
    const line = item.place === 0 ? null : outline[item.place - 1];
    if (item.place !== 0 && !line) return null;

    if (!line) {
      // 本文の先頭
      const first = doc[0];
      const id = newBlockId();
      if (first) editor.insertBlocks([{ id, type: "paragraph", content }], first.id, "before");
      else editor.insertBlocks([{ id, type: "paragraph", content }], undefined, "after");
      return id;
    }

    const target = findBlockById(doc, line.blockId);
    if (!target) return null;
    // 見出しのすぐ下・ステップの子の最後の空の段落: 空の段落 1 つだけの step なら置き換える
    const stepOf = line.kind === "stepStart" ? target : null;
    const children: any[] = stepOf?.children ?? [];
    if (line.kind === "stepStart") {
      if (target.type !== "step") return null;
      if (children.length === 1 && isEmptyParagraph(children[0]) && !replaced.has(children[0].id)) {
        replaced.add(children[0].id);
        editor.updateBlock(children[0].id, { content });
        return children[0].id;
      }
      const id = newBlockId();
      if (children.length > 0) editor.insertBlocks([{ id, type: "paragraph", content }], children[0].id, "before");
      else editor.updateBlock(target.id, { children: [{ id, type: "paragraph", content }] });
      return id;
    }
    if (line.kind === "block") {
      // 空の段落 1 つだけのステップの、その段落への書き込みは置き換え（今までの動きを保つ）
      const parent = line.step === null ? null : findParentStep(doc, target.id);
      if (
        parent &&
        (parent.children ?? []).length === 1 &&
        isEmptyParagraph(target) &&
        !replaced.has(target.id)
      ) {
        replaced.add(target.id);
        editor.updateBlock(target.id, { content });
        return target.id;
      }
    }
    // block の行はそのブロックの後ろ、stepEnd の行はステップのブロックの後ろ（ステップの外）
    const id = newBlockId();
    editor.insertBlocks([{ id, type: "paragraph", content }], target.id, "after");
    return id;
  };

  const run = () => {
    for (const item of items) {
      try {
        const id = insertOne(item);
        if (!id) {
          missing += 1;
          continue;
        }
        lastAdded.set(item.place, id);
        insertedBlocks.push({ id, recordId: item.recordId });
      } catch {
        // 編集中に対象が消えた場合は足せなかったものとして数える
        missing += 1;
      }
    }
  };

  if (typeof editor.transact === "function") editor.transact(run);
  else run();
  return { inserted: insertedBlocks.length, missing, insertedBlocks };
}

/** blockId を直接の子に持つ step ブロック（入れ子の step も探す） */
function findParentStep(doc: any[], blockId: string): any | null {
  for (const b of doc ?? []) {
    if (!b || typeof b !== "object") continue;
    const children: any[] = Array.isArray(b.children) ? b.children : [];
    if (b.type === "step" && children.some((c: any) => c?.id === blockId)) return b;
    const deeper = findParentStep(children, blockId);
    if (deeper) return deeper;
  }
  return null;
}
