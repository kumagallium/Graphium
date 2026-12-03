import { describe, expect, it, vi } from "vitest";
import { insertRecordsIntoSteps, recordingStartFromName } from "./apply-records";

describe("recordingStartFromName", () => {
  it("会議録音のファイル名からだけ開始時刻を作る", () => {
    const d = recordingStartFromName("meeting-20261202-0958.wav");
    expect(d?.getFullYear()).toBe(2026);
    expect(d?.getMonth()).toBe(11);
    expect(d?.getHours()).toBe(9);
    expect(d?.getMinutes()).toBe(58);
    expect(recordingStartFromName("voice.wav")).toBeNull();
    // アプリで録った音声ノートは表示名で登録される（録ったときの言語の形）
    for (const name of ["会議 2026-12-02 09:58.wav", "Meeting 2026-12-02 09:58.wav", "회의 2026-12-02 09:58.wav"]) {
      const s = recordingStartFromName(name);
      expect([s?.getFullYear(), s?.getMonth(), s?.getDate(), s?.getHours(), s?.getMinutes()]).toEqual([2026, 11, 2, 9, 58]);
    }
    expect(recordingStartFromName("会議 2026-13-02 09:58.wav")).toBeNull();
    expect(recordingStartFromName("パン作りの記録 2026-12-02 09:58.m4a")).toBeNull();
    expect(recordingStartFromName("meeting-20261302-0958.wav")).toBeNull();
  });
});

describe("insertRecordsIntoSteps", () => {
  it("リンクやメンションだけの段落は空とみなさず、置き換えない", () => {
    for (const content of [
      [{ type: "link", href: "https://example.com", content: [] }],
      [{ type: "mention", props: { noteId: "n1" } }],
      [{ type: "text", text: "  ", styles: {} }, { type: "mention", props: { noteId: "n1" } }],
    ]) {
      const document = [{ id: "s1", type: "step", children: [{ id: "p1", type: "paragraph", content, children: [] }] }];
      const editor = { document, updateBlock: vi.fn(), insertBlocks: vi.fn() };
      const r = insertRecordsIntoSteps(editor, [{ stepBlockId: "s1", text: "A" }]);
      expect(r.inserted).toBe(1);
      expect(editor.updateBlock).not.toHaveBeenCalled();
      expect(editor.insertBlocks.mock.calls[0][1]).toBe("p1");
      expect(editor.insertBlocks.mock.calls[0][2]).toBe("after");
    }
  });

  it("空の初期段落は置き換え、続きはその後ろに入れる", () => {
    const document = [
      { id: "s1", type: "step", children: [{ id: "p1", type: "paragraph", content: [], children: [] }] },
    ];
    const editor = { document, updateBlock: vi.fn(), insertBlocks: vi.fn() };
    const r = insertRecordsIntoSteps(editor, [
      { stepBlockId: "s1", text: "A" },
      { stepBlockId: "s1", text: "B" },
    ]);
    expect(r).toMatchObject({ inserted: 2, missing: 0 });
    // 入れた段落の id が返る（置き換えた p1 と、新しく足した段落）。頭に時刻は付かない
    expect(r.insertedBlocks).toHaveLength(2);
    expect(r.insertedBlocks[0].id).toBe("p1");
    expect(r.insertedBlocks[1].id).toBe(editor.insertBlocks.mock.calls[0][0][0].id);
    expect(editor.insertBlocks.mock.calls[0][0][0].content[0].text).toBe("B");
    expect(editor.updateBlock).toHaveBeenCalledWith("p1", { content: [{ type: "text", text: "A", styles: {} }] });
    const [blocks, ref, pos] = editor.insertBlocks.mock.calls[0];
    expect(blocks[0].content[0].text).toBe("B");
    expect([ref, pos]).toEqual(["p1", "after"]);
  });
  it("子があれば最後の子の後ろ・無ければ children を作る・見つからないものは missing", () => {
    const document = [
      { id: "s1", type: "step", children: [{ id: "p1", type: "paragraph", content: [{ type: "text", text: "既存" }] }] },
      { id: "s2", type: "step", children: [] },
      { id: "x", type: "paragraph", children: [] },
    ];
    const editor = { document, updateBlock: vi.fn(), insertBlocks: vi.fn() };
    const r = insertRecordsIntoSteps(editor, [
      { stepBlockId: "s1", text: "A" },
      { stepBlockId: "s2", text: "B" },
      { stepBlockId: "x", text: "C" },
      { stepBlockId: "none", text: "D" },
    ]);
    expect(r).toMatchObject({ inserted: 2, missing: 2 });
    expect(r.insertedBlocks).toHaveLength(2);
    expect(editor.insertBlocks.mock.calls[0][1]).toBe("p1");
    expect(editor.updateBlock.mock.calls[0][0]).toBe("s2");
    expect(editor.updateBlock.mock.calls[0][1].children[0].content[0].text).toBe("B");
  });
  it("transact があれば 1 つにまとめる", () => {
    const document = [{ id: "s1", type: "step", children: [{ id: "p1", type: "paragraph", content: [{ type: "text", text: "x" }] }] }];
    const transact = vi.fn((fn: () => void) => fn());
    const editor = { document, updateBlock: vi.fn(), insertBlocks: vi.fn(), transact };
    insertRecordsIntoSteps(editor, [{ stepBlockId: "s1", text: "A" }, { stepBlockId: "s1", text: "B" }]);
    expect(transact).toHaveBeenCalledTimes(1);
    expect(editor.insertBlocks).toHaveBeenCalledTimes(2);
  });
});
