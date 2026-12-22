// @vitest-environment jsdom
// 目印を実物の BlockNoteEditor で確かめる

import { afterEach, describe, expect, it, vi } from "vitest";
import { BlockNoteEditor, BlockNoteSchema, defaultBlockSpecs } from "@blocknote/core";
import { StepBlock } from "../../blocks/step/view";
import { addAskMark, removeAskMark, restoreAskMark, voiceAskMarkExtension } from "./ask-mark";
import { undoWrite, writeAtCursor } from "./editor-ops";

const now = new Date();
const mounted: any[] = [];
function makeEditor(initialContent: any[]): { e: any; el: HTMLElement } {
  const schema = BlockNoteSchema.create({ blockSpecs: { ...defaultBlockSpecs, step: StepBlock() } as any });
  const e = BlockNoteEditor.create({ schema, initialContent, extensions: [voiceAskMarkExtension()] } as any);
  const el = document.createElement("div");
  document.body.append(el);
  e.mount(el);
  mounted.push(e);
  return { e, el };
}
afterEach(() => {
  for (const e of mounted.splice(0)) e.unmount();
  document.body.innerHTML = "";
});
const para = (id: string, text: string) => ({ id, type: "paragraph", content: text ? [{ type: "text", text, styles: {} }] : [] });
const txt = (b: any): string => (b.content ?? []).map((x: any) => x.text ?? "").join("");
const texts = (blocks: any[]): string[] => blocks.map(txt).filter(Boolean);
const marks = () => [...document.querySelectorAll<HTMLElement>(".gm-voice-ask-mark")];
/** 書いた文をチャットへ移したときと同じ順で、目印を置いてから段落を消す */
function sendAway(e: any, w: any, text: string, onRestore?: any) {
  const id = addAskMark(e, w.blockId, { text, onRestore });
  undoWrite(e, w);
  return id;
}

describe("チャットへ移した文の目印", () => {
  it("文書には入らず、画面にだけ出る", () => {
    const { e } = makeEditor([para("p1", "前"), para("p2", "後ろ")]);
    e.setTextCursorPosition("p1", "end");
    const w = writeAtCursor(e, "これで足りるんだっけ", { now });
    sendAway(e, w, "これで足りるんだっけ");
    expect(texts(e.document)).toEqual(["前", "後ろ"]);
    expect(marks()).toHaveLength(1);
    expect(marks()[0].textContent).toContain("これで足りるんだっけ");
  });

  it("あとに文を書いても、戻すと元の場所に入る", () => {
    const { e } = makeEditor([para("p1", "前"), para("p2", "後ろ")]);
    e.setTextCursorPosition("p1", "end");
    const id = sendAway(e, writeAtCursor(e, "質問", { now }), "質問");
    writeAtCursor(e, "次の文", { now });
    writeAtCursor(e, "その次", { now });
    expect(restoreAskMark(e, id)).toBeTruthy();
    expect(texts(e.document)).toEqual(["前", "質問", "次の文", "その次", "後ろ"]);
    expect(marks()).toHaveLength(0);
  });

  it("戻した直後に話した文は、戻した文の後ろに続く", () => {
    const { e } = makeEditor([para("p1", "前"), para("p2", "後ろ")]);
    e.setTextCursorPosition("p1", "end");
    const id = sendAway(e, writeAtCursor(e, "質問", { now }), "質問");
    restoreAskMark(e, id);
    writeAtCursor(e, "次の文", { now });
    expect(texts(e.document)).toEqual(["前", "質問", "次の文", "後ろ"]);
  });

  it("空の段落に書いた文は、その段落へ戻る", () => {
    const { e } = makeEditor([para("p1", "前"), para("p2", "")]);
    e.setTextCursorPosition("p2", "start");
    const id = sendAway(e, writeAtCursor(e, "質問", { now }), "質問");
    expect(restoreAskMark(e, id)).toEqual({ blockId: "p2", replacedEmpty: true });
    expect(texts(e.document)).toEqual(["前", "質問"]);
  });

  it("空の段落に書いた文は、そこへ次の文が入ったあとも、その前に戻る", () => {
    const { e } = makeEditor([para("p1", "前"), para("p2", "")]);
    e.setTextCursorPosition("p2", "start");
    const id = sendAway(e, writeAtCursor(e, "質問", { now }), "質問");
    writeAtCursor(e, "次の文", { now });
    restoreAskMark(e, id);
    expect(texts(e.document)).toEqual(["前", "質問", "次の文"]);
  });

  it("ステップの中身がそれだけだったとき、ステップの中へ戻る", () => {
    const { e } = makeEditor([
      { id: "s1", type: "step", content: [{ type: "text", text: "計量", styles: {} }], children: [] },
      para("p2", "後ろ"),
    ]);
    e.setTextCursorPosition("s1", "end");
    const id = sendAway(e, writeAtCursor(e, "質問", { now }), "質問");
    expect(marks()).toHaveLength(1);
    expect(restoreAskMark(e, id)).toBeTruthy();
    expect(texts(e.document[0].children)).toEqual(["質問"]);
    expect(texts(e.document)).toEqual(["計量", "後ろ"]);
  });

  it("前の段落が消えても目印は残り、戻せる", () => {
    const { e } = makeEditor([para("p0", "最初"), para("p1", "前"), para("p2", "後ろ")]);
    e.setTextCursorPosition("p1", "end");
    const id = sendAway(e, writeAtCursor(e, "質問", { now }), "質問");
    e.removeBlocks(["p1"]);
    expect(marks()).toHaveLength(1);
    restoreAskMark(e, id);
    expect(texts(e.document)).toEqual(["最初", "質問", "後ろ"]);
  });

  it("「ノートに戻す」を押すと戻り、× は目印だけ消す", () => {
    const onRestore = vi.fn();
    const { e } = makeEditor([para("p1", "前"), para("p2", "後ろ")]);
    e.setTextCursorPosition("p1", "end");
    sendAway(e, writeAtCursor(e, "質問", { now }), "質問", onRestore);
    marks()[0].querySelector<HTMLButtonElement>(".gm-voice-ask-mark-restore")!.click();
    expect(texts(e.document)).toEqual(["前", "質問", "後ろ"]);
    expect(onRestore).toHaveBeenCalledTimes(1);
    const id = sendAway(e, writeAtCursor(e, "もう 1 つ", { now }), "もう 1 つ");
    marks()[0].querySelector<HTMLButtonElement>(".gm-voice-ask-mark-close")!.click();
    expect(marks()).toHaveLength(0);
    expect(restoreAskMark(e, id)).toBeNull();
    removeAskMark(e, id);
    expect(texts(e.document)).toEqual(["前", "質問", "後ろ"]);
  });
});
