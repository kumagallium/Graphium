// 声で書く: AI への質問・頼みごとと見分けてチャットへ移した文の、元の場所に出す目印。
//
// 見分けは外れることがある。書いていた場所から文が消えるだけだと、取り違えに気づけず、戻し方も分からない。
// 目印は画面に出るだけで、文書（保存・書き出し・共有・索引）には入らない。ノートを閉じると消える。

import { createExtension } from "@blocknote/core";
import { Extension as TiptapExtension } from "@tiptap/core";
import { Plugin, PluginKey } from "prosemirror-state";
import type { Node as PMNode } from "prosemirror-model";
import { Decoration, DecorationSet } from "prosemirror-view";
import { t } from "../../i18n";
import { findBlockById } from "../voice-routing/apply-records";
import type { VoiceWrite } from "./editor-ops";

export type AskMark = {
  id: string;
  /** 話した文（戻すときに書く文） */
  text: string;
  /** 目印のボタンで戻したときに呼ぶ */
  onRestore?: (write: VoiceWrite) => void;
};

type PlacedMark = AskMark & { pos: number };
type Meta = { add: PlacedMark } | { remove: string };

export const askMarkPluginKey = new PluginKey<PlacedMark[]>("voice-ask-marks");

let seq = 0;
const newId = (): string => globalThis.crypto?.randomUUID?.() ?? `voice-ask-${Date.now().toString(36)}-${seq++}`;

function blockPos(doc: PMNode, blockId: string): number | null {
  let hit: number | null = null;
  doc.descendants((node, pos) => {
    if (hit !== null) return false;
    if (node.type.name === "blockContainer" && node.attrs.id === blockId) hit = pos;
    return hit === null;
  });
  return hit;
}

const readMarks = (editor: any): PlacedMark[] => {
  const state = editor?.prosemirrorState;
  return state ? (askMarkPluginKey.getState(state) ?? []) : [];
};

const send = (editor: any, meta: Meta): void => {
  editor.transact((tr: any) => tr.setMeta(askMarkPluginKey, meta));
};

/** これから消す段落の場所に目印を置く。置けなければ null（目印が無くても「取り消し」で戻せる） */
export function addAskMark(editor: any, blockId: string, mark: Omit<AskMark, "id">): string | null {
  try {
    const state = editor?.prosemirrorState;
    if (!state || !askMarkPluginKey.get(state)) return null;
    const pos = blockPos(state.doc, blockId);
    if (pos === null) return null;
    const id = newId();
    send(editor, { add: { ...mark, id, pos } });
    return id;
  } catch {
    return null;
  }
}

export function removeAskMark(editor: any, id: string | null | undefined): void {
  if (!id) return;
  try {
    if (readMarks(editor).some((m) => m.id === id)) send(editor, { remove: id });
  } catch {
    // 目印が消せなくても文書には影響しない
  }
}

/** 目印の場所に文を書き戻し、目印を消す。目印がもう無ければ null */
export function restoreAskMark(editor: any, id: string | null | undefined): VoiceWrite | null {
  if (!id) return null;
  try {
    const mark = readMarks(editor).find((m) => m.id === id);
    if (!mark) return null;
    const $pos = editor.prosemirrorState.doc.resolve(mark.pos);
    const content = [{ type: "text", text: mark.text, styles: {} }];
    const block = { id: newId(), type: "paragraph", content };
    const cursorId = cursorBlockId(editor);
    const before: string | undefined = $pos.nodeBefore?.attrs?.id;
    const after: string | undefined = $pos.nodeAfter?.attrs?.id;
    let write: VoiceWrite = { blockId: block.id, replacedEmpty: false };
    let anchor = before;
    if ($pos.parent.type.name === "blockContainer") {
      // ステップの中身が無くなった: 目印はステップの題のすぐ下にある
      anchor = $pos.parent.attrs.id as string;
      const owner = findBlockById(editor.document ?? [], anchor);
      if (!owner) return null;
      const first = owner.children?.[0];
      if (first) editor.insertBlocks([block], first.id, "before");
      else if (owner.type === "step") editor.updateBlock(anchor, { children: [block] });
      else editor.insertBlocks([block], anchor, "after");
    } else if (after && isEmptyParagraph(findBlockById(editor.document ?? [], after))) {
      // 空の段落に書いた文だった: 空に戻っている段落へ書く
      editor.updateBlock(after, { content });
      write = { blockId: after, replacedEmpty: true };
      anchor = after;
    } else if (before) {
      editor.insertBlocks([block], before, "after");
    } else if (after) {
      editor.insertBlocks([block], after, "before");
    } else {
      return null;
    }
    // カーソルが目印の直前にあるときだけ移す（次の文が、戻した文より前に入らないように）
    if (cursorId && cursorId === anchor) editor.setTextCursorPosition(write.blockId, "end");
    removeAskMark(editor, id);
    return write;
  } catch {
    return null;
  }
}

function cursorBlockId(editor: any): string | null {
  try {
    return editor.getTextCursorPosition?.()?.block?.id ?? null;
  } catch {
    return null;
  }
}

const isEmptyParagraph = (b: any): boolean =>
  b?.type === "paragraph" && !(b.content ?? []).length && !(b.children ?? []).length;

function renderMark(editor: any, mark: PlacedMark): HTMLElement {
  const el = document.createElement("div");
  el.className = "gm-voice-ask-mark";
  el.contentEditable = "false";
  el.setAttribute("role", "note");

  const text = document.createElement("span");
  text.className = "gm-voice-ask-mark-text";
  text.textContent = t("voiceWriting.askMark.sent", { text: mark.text });
  text.title = mark.text;

  const button = (label: string, cls: string, onClick: () => void) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = cls;
    // 押してもエディタのカーソルを動かさない（iPad でキーボードを出さない）
    b.addEventListener("mousedown", (e) => e.preventDefault());
    b.addEventListener("click", (e) => {
      e.preventDefault();
      onClick();
    });
    b.textContent = label;
    return b;
  };
  const restore = button(t("voiceWriting.askMark.restore"), "gm-voice-ask-mark-restore", () => {
    const write = restoreAskMark(editor, mark.id);
    if (write) mark.onRestore?.(write);
  });
  const close = button("×", "gm-voice-ask-mark-close", () => removeAskMark(editor, mark.id));
  close.setAttribute("aria-label", t("voiceWriting.askMark.dismiss"));
  el.append(text, restore, close);
  return el;
}

function buildDecorations(editor: any, doc: PMNode, marks: PlacedMark[]): DecorationSet {
  if (marks.length === 0) return DecorationSet.empty;
  return DecorationSet.create(
    doc,
    marks.map((m) =>
      Decoration.widget(m.pos, () => renderMark(editor, m), {
        side: -1,
        key: `voice-ask-${m.id}`,
        ignoreSelection: true,
        stopEvent: () => true,
      }),
    ),
  );
}

/** 目印を置ける場所か（段落と段落の間、またはステップの題と中身の間） */
function isBetweenBlocks(doc: PMNode, pos: number): boolean {
  if (pos < 1 || pos > doc.content.size) return false;
  const parent = doc.resolve(pos).parent;
  return !parent.isTextblock && parent.type.name !== "doc";
}

/** BlockNote の editor 生成時に `extensions` へ渡す拡張 */
export const voiceAskMarkExtension = createExtension(({ editor }) => ({
  key: "voice-ask-marks",
  tiptapExtensions: [
    TiptapExtension.create({
      name: "voiceAskMarks",
      addProseMirrorPlugins() {
        return [
          new Plugin<PlacedMark[]>({
            key: askMarkPluginKey,
            state: {
              init: () => [],
              apply: (tr, old, _oldState, newState) => {
                const meta = tr.getMeta(askMarkPluginKey) as Meta | undefined;
                let marks = old;
                if (tr.docChanged && marks.length > 0) {
                  // 前後の段落が消えても残るよう、位置だけを追う。後ろに足した文は目印より下になる
                  marks = marks
                    .map((m) => ({ ...m, pos: tr.mapping.map(m.pos, -1) }))
                    .filter((m) => isBetweenBlocks(newState.doc, m.pos));
                }
                if (meta && "add" in meta) marks = [...marks, meta.add];
                if (meta && "remove" in meta) marks = marks.filter((m) => m.id !== meta.remove);
                return marks;
              },
            },
            props: {
              decorations: (state) => buildDecorations(editor, state.doc, askMarkPluginKey.getState(state) ?? []),
            },
          }),
        ];
      },
    }),
  ],
}));
