// 声で書く: ノートへの操作（カーソルの場所へ書く・ステップへ移る・書いたものを取り消す）

import { collectAllSteps } from "../../blocks/step/view";
import { appendParagraphToStep, findBlockById, formatRecordText } from "../voice-routing/apply-records";

export type VoiceWrite = { blockId: string; replacedEmpty: boolean };

let seq = 0;
function newBlockId(): string {
  return globalThis.crypto?.randomUUID?.() ?? `voice-writing-${Date.now().toString(36)}-${seq++}`;
}

/** id のブロックまでの祖先（自分は含まない・外側から）。無ければ null */
function ancestorsOf(blocks: any[], id: string, trail: any[] = []): any[] | null {
  for (const b of blocks ?? []) {
    if (!b || typeof b !== "object") continue;
    if (b.id === id) return trail;
    const hit = ancestorsOf(b.children ?? [], id, [...trail, b]);
    if (hit) return hit;
  }
  return null;
}

/** 文書順（先行順）に並べた全ブロック */
function flatten(blocks: any[], out: any[] = []): any[] {
  for (const b of blocks ?? []) {
    if (!b || typeof b !== "object") continue;
    out.push(b);
    flatten(b.children ?? [], out);
  }
  return out;
}

const isEmptyParagraph = (b: any) =>
  b?.type === "paragraph" &&
  !(b.content ?? []).some((c: any) => typeof c?.text === "string" && c.text.trim() !== "") &&
  !(b.children ?? []).length;

function cursorBlock(editor: any): any | null {
  try {
    const b = editor.getTextCursorPosition?.()?.block;
    if (b?.id) return findBlockById(editor.document ?? [], b.id) ?? b;
  } catch {
    // カーソルが取れないときは文書の最後に書く
  }
  const doc: any[] = editor.document ?? [];
  return doc[doc.length - 1] ?? null;
}

function putCursorAtEnd(editor: any, id: string): void {
  try {
    editor.setTextCursorPosition(id, "end");
  } catch {
    // 置けなくても書いた内容は残る
  }
}

/** 今のカーソルの場所へ段落として書く。書けなければ null */
export function writeAtCursor(editor: any, text: string, opts: { now: Date }): VoiceWrite | null {
  if (!editor || !text) return null;
  const block = cursorBlock(editor);
  if (!block) return null;
  const doc: any[] = editor.document ?? [];
  const inStepBody =
    block.type === "step" || (ancestorsOf(doc, block.id) ?? []).some((a) => a.type === "step");
  const body = inStepBody ? formatRecordText(text, 0, opts.now) : text;
  const content = [{ type: "text", text: body, styles: {} }];
  try {
    let result: VoiceWrite | null;
    if (block.type === "step") {
      const r = appendParagraphToStep(editor, block.id, body);
      result = r ? { blockId: r.id, replacedEmpty: r.replacedEmpty } : null;
    } else if (isEmptyParagraph(block)) {
      editor.updateBlock(block.id, { content });
      result = { blockId: block.id, replacedEmpty: true };
    } else {
      const id = newBlockId();
      editor.insertBlocks([{ id, type: "paragraph", content }], block.id, "after");
      result = { blockId: id, replacedEmpty: false };
    }
    if (!result) return null;
    putCursorAtEnd(editor, result.blockId);
    return result;
  } catch {
    return null;
  }
}

/** ステップへカーソルを移す。本文の最後の子の末尾、子が無ければ題の末尾 */
export function moveToStep(editor: any, which: "next" | number): boolean {
  if (!editor) return false;
  const doc: any[] = editor.document ?? [];
  const steps = collectAllSteps(doc);
  let target: string | undefined;
  if (typeof which === "number") {
    target = steps[which - 1]?.blockId;
  } else {
    const cur = cursorBlock(editor);
    const curStepId = cur
      ? [...(ancestorsOf(doc, cur.id) ?? []), cur].reverse().find((b) => b.type === "step")?.id
      : undefined;
    if (curStepId) {
      const i = steps.findIndex((s) => s.blockId === curStepId);
      target = steps[i + 1]?.blockId;
    } else {
      const flat = flatten(doc);
      const at = cur ? flat.findIndex((b) => b.id === cur.id) : -1;
      const stepIds = new Set(steps.map((s) => s.blockId));
      target = flat.slice(at + 1).find((b) => stepIds.has(b.id))?.id;
    }
  }
  if (!target) return false;
  const step = findBlockById(doc, target);
  if (!step) return false;
  const children: any[] = step.children ?? [];
  const last = children[children.length - 1];
  try {
    if (last) {
      try {
        editor.setTextCursorPosition(last.id, "end");
        return true;
      } catch {
        // 末尾の子が文字を持たないブロックなら題へ
      }
    }
    editor.setTextCursorPosition(step.id, "end");
    return true;
  } catch {
    return false;
  }
}

/** 書いた段落を消す（空の段落を置き換えていたら中身だけ空に戻す）。もう無ければ false */
export function undoWrite(editor: any, w: VoiceWrite): boolean {
  if (!editor) return false;
  const block = findBlockById(editor.document ?? [], w.blockId);
  if (!block) return false;
  // 消したあとのカーソルの置き場（文書順で 1 つ前のブロック）。置き直さないと、次の発話が
  // カーソルを見失って文書の末尾へ書かれてしまう
  const all = flatten(editor.document ?? []);
  const idx = all.findIndex((b) => b.id === w.blockId);
  const prev = idx > 0 ? all[idx - 1] : null;
  try {
    if (w.replacedEmpty) {
      editor.updateBlock(w.blockId, { content: [] });
      putCursorAtEnd(editor, w.blockId);
    } else {
      editor.removeBlocks([w.blockId]);
      if (prev) putCursorAtEnd(editor, prev.id);
    }
    return true;
  } catch {
    return false;
  }
}
