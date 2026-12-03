// 声で書く: ノートへの操作（カーソルの場所へ書く・ステップへ移る・書いたものを取り消す）

import { collectAllSteps } from "../../blocks/step/view";
import { appendParagraphToStep, findBlockById, formatRecordText } from "../voice-routing/apply-records";
import {
  MAX_VOICE_TURN_TABLE_COLS,
  MAX_VOICE_TURN_TABLE_ROWS,
  type VoiceTurnResult,
} from "./turn-types";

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
/** 文書の最後のブロックの末尾へカーソルを置く（「最後へ」） */
export function moveToEnd(editor: any): boolean {
  if (!editor) return false;
  const all = flatten(editor.document ?? []);
  const last = all[all.length - 1];
  if (!last) return false;
  putCursorAtEnd(editor, last.id);
  return true;
}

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

// ── 段 2: AI が返したものでの組み直し（触るのは今回書いた段落だけ） ──

/** ステップの中で段落の頭に付く時刻（`[09:05] ` / `[01:23] `） */
const TIME_PREFIX_RE = /^\[\d{1,2}:\d{2}(?::\d{2})?\] /;

const blockText = (b: any): string =>
  (Array.isArray(b?.content) ? b.content : []).map((c: any) => (typeof c?.text === "string" ? c.text : "")).join("");

/**
 * 書いた段落の文を置き換える。今の文（頭の時刻を除く）が expectedText と同じときだけ。
 * 利用者が手で直していたら触らない。頭の時刻は残す
 */
export function replaceWrittenText(editor: any, blockId: string, expectedText: string, newText: string): boolean {
  if (!editor || !newText) return false;
  const block = findBlockById(editor.document ?? [], blockId);
  if (!block) return false;
  const now = blockText(block);
  let prefix: string | null = null;
  if (now === expectedText) prefix = "";
  else {
    const m = TIME_PREFIX_RE.exec(now);
    if (m && now.slice(m[0].length) === expectedText) prefix = m[0];
  }
  if (prefix === null) return false;
  try {
    editor.updateBlock(blockId, { content: [{ type: "text", text: prefix + newText, styles: {} }] });
    return true;
  } catch {
    return false;
  }
}

/** 段落の今の文（頭の時刻を除く）。無ければ null */
export function currentBlockText(editor: any, blockId: string): string | null {
  const block = findBlockById(editor?.document ?? [], blockId);
  if (!block) return null;
  const now = blockText(block);
  const m = TIME_PREFIX_RE.exec(now);
  return m ? now.slice(m[0].length) : now;
}

/** ids を文書の順に並べ直す（文書に無いものは除く） */
export function orderBlockIds(editor: any, ids: string[]): string[] {
  const order = new Map(flatten(editor?.document ?? []).map((b, i) => [b.id as string, i]));
  return [...new Set(ids)].filter((id) => order.has(id)).sort((a, b) => order.get(a)! - order.get(b)!);
}

/** ids が、同じ親の下で隣り合って（この順に）並んでいるか。表にしてよい条件 */
export function areAdjacentSiblings(editor: any, ids: string[]): boolean {
  if (!ids.length) return false;
  const find = (blocks: any[]): any[] | null => {
    for (const b of blocks ?? []) {
      if (!b || typeof b !== "object") continue;
      if (b.id === ids[0]) return blocks;
      const hit = find(b.children ?? []);
      if (hit) return hit;
    }
    return null;
  };
  const siblings = find(editor?.document ?? []);
  if (!siblings) return false;
  const start = siblings.findIndex((b) => b?.id === ids[0]);
  return ids.every((id, i) => siblings[start + i]?.id === id);
}

/** 組み直してよいブロックの型（段落だけ。step などの型は変えない） */
const EDITABLE_TYPES = new Set(["paragraph", "bulletListItem", "numberedListItem"]);

export type VoiceTurnEdit = Extract<VoiceTurnResult, { type: "edit" }>;

/** 組み直しを元に戻すための情報 */
export type EditUndo =
  | { kind: "retype"; items: Array<{ id: string; type: string }> }
  | { kind: "heading"; id: string }
  | {
      kind: "table";
      tableId: string;
      /** 表に置き換えた段落（元の id・中身のまま） */
      removed: any[];
    };

/** 表の中身を BlockNote の形に（空の行・列は作らず、行ごとの列数をそろえる） */
function buildTableContent(rows: string[][]): any {
  const clipped = rows
    .slice(0, MAX_VOICE_TURN_TABLE_ROWS)
    .map((r) => (Array.isArray(r) ? r : []).slice(0, MAX_VOICE_TURN_TABLE_COLS).map((c) => String(c ?? "")));
  const cols = Math.max(1, ...clipped.map((r) => r.length));
  return {
    type: "tableContent",
    rows: clipped.map((r) => ({
      cells: Array.from({ length: cols }, (_, i) => (r[i] ? [{ type: "text", text: r[i], styles: {} }] : [])),
    })),
  };
}

/** 組み直し。文書に無い target は除く（全部無ければ null）。カーソルは組み直した最後のブロックの末尾へ */
export function applyTurnEdit(editor: any, edit: VoiceTurnEdit, opts: { now: Date }): EditUndo | null {
  void opts;
  if (!editor || !edit) return null;
  const doc: any[] = editor.document ?? [];
  const found = (edit.targets ?? []).map((id) => findBlockById(doc, id)).filter(Boolean) as any[];
  if (edit.targets?.length && found.length === 0) return null;
  // 段落でないもの（step など）は触らない
  if (found.some((b) => !EDITABLE_TYPES.has(b.type))) return null;
  try {
    switch (edit.action) {
      case "bullets":
      case "numbered": {
        if (found.length === 0) return null;
        const type = edit.action === "bullets" ? "bulletListItem" : "numberedListItem";
        const items = found.map((b) => ({ id: b.id as string, type: b.type as string }));
        for (const b of found) editor.updateBlock(b.id, { type });
        putCursorAtEnd(editor, found[found.length - 1].id);
        return { kind: "retype", items };
      }
      case "heading": {
        const text = (edit.heading ?? "").trim();
        if (!text) return null;
        const id = newBlockId();
        const heading = { id, type: "heading", props: { level: 3 }, content: [{ type: "text", text, styles: {} }] };
        if (found.length > 0) {
          editor.insertBlocks([heading], found[0].id, "before");
        } else {
          const cur = cursorBlock(editor);
          if (!cur) return null;
          if (cur.type === "step") {
            const kids: any[] = cur.children ?? [];
            if (kids.length > 0) editor.insertBlocks([heading], kids[kids.length - 1].id, "after");
            else editor.updateBlock(cur.id, { children: [heading] });
          } else {
            editor.insertBlocks([heading], cur.id, "after");
          }
        }
        putCursorAtEnd(editor, id);
        return { kind: "heading", id };
      }
      case "table": {
        if (found.length === 0 || !edit.rows?.length) return null;
        // 同じ親の下で隣り合う段落だけ（取り消しで元の場所へ戻せる形）
        if (found.length !== edit.targets.length || !areAdjacentSiblings(editor, found.map((b) => b.id))) return null;
        const tableId = newBlockId();
        const table = { id: tableId, type: "table", content: buildTableContent(edit.rows) };
        // 取り消しで元の id のまま戻せるよう、消す前に中身ごと控える
        const removed = found.map((b) => structuredClone(b));
        editor.insertBlocks([table], found[0].id, "before");
        editor.removeBlocks(found.map((b) => b.id));
        putCursorAtEnd(editor, tableId);
        return { kind: "table", tableId, removed };
      }
    }
  } catch {
    return null;
  }
  return null;
}

/** 組み直しを元に戻す。戻せなければ false */
export function undoTurnEdit(editor: any, u: EditUndo): boolean {
  if (!editor || !u) return false;
  try {
    switch (u.kind) {
      case "retype": {
        let last: string | null = null;
        for (const it of u.items) {
          if (!findBlockById(editor.document ?? [], it.id)) continue;
          editor.updateBlock(it.id, { type: it.type });
          last = it.id;
        }
        if (last) putCursorAtEnd(editor, last);
        return last !== null;
      }
      case "heading": {
        if (!findBlockById(editor.document ?? [], u.id)) return false;
        const all = flatten(editor.document ?? []);
        const idx = all.findIndex((b) => b.id === u.id);
        const prev = idx > 0 ? all[idx - 1] : null;
        editor.removeBlocks([u.id]);
        if (prev) putCursorAtEnd(editor, prev.id);
        return true;
      }
      case "table": {
        if (!findBlockById(editor.document ?? [], u.tableId)) return false;
        // 表の場所へ、消した段落を元の id のまま戻してから表を消す
        editor.insertBlocks(u.removed, u.tableId, "before");
        editor.removeBlocks([u.tableId]);
        const lastId = u.removed[u.removed.length - 1]?.id;
        if (lastId) putCursorAtEnd(editor, lastId);
        return true;
      }
    }
  } catch {
    return false;
  }
  return false;
}

/**
 * 「整えています」の印。保存されない見た目だけ（DOM に data-voice-pending を付け外しする）。
 * BlockNote のブロックは `data-id` を持つ要素になる。付いた要素の中の文字が薄くなる（app.css）
 */
export function setVoicePending(editor: any, blockId: string, on: boolean): void {
  try {
    const root: ParentNode | null = editor?.domElement ?? (typeof document !== "undefined" ? document : null);
    if (!root) return;
    const esc = typeof CSS !== "undefined" && CSS.escape ? CSS.escape(blockId) : blockId.replace(/["\\]/g, "\\$&");
    root.querySelectorAll(`[data-id="${esc}"]`).forEach((el) => {
      if (on) el.setAttribute("data-voice-pending", "");
      else el.removeAttribute("data-voice-pending");
    });
  } catch {
    // 見た目だけなので失敗しても続ける
  }
}
