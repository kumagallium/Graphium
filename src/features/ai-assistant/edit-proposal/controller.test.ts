// @vitest-environment jsdom
// 反映の口。本文に重ねて見せたとき（seen）の照合と、1 回でまとめて当てたときの振る舞い

import { BlockNoteEditor } from "@blocknote/core";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ChatEditChange, ChatEditProposal } from "../../../lib/document-types";

vi.mock("../../../lib/storage/registry", () => ({ getActiveProvider: () => ({}) }));

import { diffBlocksToOps } from "./edit-ops";
import { __resetEditProposalControllerForTest, applyProposal, readEditProposalStatus, registerEditFileHost, registerLiveEditor, canUndo, syncProposalHistory, undoProposal } from "./controller";

const p = (id: string, s: string) => ({ id, type: "paragraph", props: {}, content: [{ type: "text", text: s, styles: {} }], children: [] });
const proposal = (...changes: ChatEditChange[]): ChatEditProposal => ({ id: "p", target: { kind: "note", id: "n", title: "" }, changes });
let blocks: any[];
const texts = () => blocks.map((b) => b.content.map((c: any) => c.text).join(""));

beforeEach(() => {
  __resetEditProposalControllerForTest();
  registerEditFileHost({ checkTarget: () => null } as any);
  registerLiveEditor("n", { read: () => structuredClone(blocks), write: (next) => void (blocks = next) });
});

describe("applyProposal", () => {
  const replace: ChatEditChange = { id: "r", op: "replace", blockId: "a", before: "元", after: "AI の文" };

  it("案のあとに本文が変わっていれば当てない", async () => {
    blocks = [p("a", "自分の文")];
    await applyProposal(proposal(replace), ["r"]);
    expect(texts()).toEqual(["自分の文"]);
    expect(await readEditProposalStatus("r")).toBe("stale");
  });

  it("画面で見た本文のままなら、選んだ AI の案を当てる", async () => {
    blocks = [p("a", "自分の文")];
    await applyProposal(proposal(replace), ["r"], { seen: { r: "自分の文" } });
    expect(texts()).toEqual(["AI の文"]);
    expect(await readEditProposalStatus("r")).toBe("applied");
  });

  it("見たあとに本文がさらに変わっていれば、当てない", async () => {
    blocks = [p("a", "もう一度直した文")];
    await applyProposal(proposal(replace), ["r"], { seen: { r: "自分の文" } });
    expect(texts()).toEqual(["もう一度直した文"]);
  });

  it("エディタの ⌘Z とやり直しに、状態が付いていく", async () => {
    blocks = [p("a", "元")];
    const before = structuredClone(blocks);
    const plan = proposal(replace);
    await applyProposal(plan, ["r"]);
    const after = structuredClone(blocks);
    syncProposalHistory("n", before);
    expect(await readEditProposalStatus("r")).toBe("pending");
    expect(canUndo(["r"])).toBe(false);
    syncProposalHistory("n", after);
    expect(await readEditProposalStatus("r")).toBe("applied");
    syncProposalHistory("n", [p("a", "別の文")]);
    expect(await readEditProposalStatus("r")).toBe("applied");
  });

  it("同じ段落の書き換えと、その後ろへの追加を、まとめて当てられる", async () => {
    blocks = [p("a", "元")];
    await applyProposal(proposal(replace, { id: "i", op: "insert", blockId: "a", before: "元", after: "追記" }), ["r", "i"]);
    expect(texts()).toEqual(["AI の文", "追記"]);
  });

  it("同じ段落の後ろへの追加と削除が組でも、追加が入る", async () => {
    blocks = [p("a", "元"), p("b", "次")];
    await applyProposal(
      proposal({ id: "d", op: "delete", blockId: "a", before: "元" }, { id: "i", op: "insert", blockId: "a", before: "元", after: "追記" }),
      ["d", "i"],
    );
    expect(texts()).toEqual(["追記", "次"]);
  });
});

describe("本物のエディタの履歴と、反映の状態", () => {
  let editor: any;
  const live = () => editor.document.map((b: any) => b.content.map((c: any) => c.text).join(""));
  const status = readEditProposalStatus;
  const sync = () => syncProposalHistory("n", editor.document);
  /** 履歴のまとまりを切る（続けて 500 ms 以内の変更は、⌘Z 1 回でまとめて戻る） */
  const later = () => new Promise((r) => setTimeout(r, 550));

  beforeEach(() => {
    editor = BlockNoteEditor.create({
      initialContent: [
        { id: "a", type: "paragraph", content: "元" },
        { id: "b", type: "paragraph", content: "次" },
      ],
    } as any);
    editor.mount(document.createElement("div"));
    registerLiveEditor("n", {
      read: () => structuredClone(editor.document),
      write: (next) =>
        editor.transact(() => {
          for (const op of diffBlocksToOps(editor.document, next)) {
            if (op.kind === "remove") editor.removeBlocks(op.ids);
            else if (op.kind === "update") editor.updateBlock(op.id, op.block);
            else if (op.kind === "insert") editor.insertBlocks(op.blocks, op.refId, op.placement);
          }
        }),
    });
  });

  const insert: ChatEditChange = { id: "i", op: "insert", blockId: "a", before: "元", after: "追記" };

  it("「元に戻す」のあとの ⌘Z で AI の文が戻ったら、反映済みに戻る（もう一度当てて二重にしない）", async () => {
    await applyProposal(proposal(insert), ["i"]);
    await later();
    expect(await undoProposal(["i"])).toBe(true);
    expect(live()).toEqual(["元", "次"]);
    expect(await status("i")).toBe("pending");
    await later();
    editor.undo();
    sync();
    expect(live()).toEqual(["元", "追記", "次"]);
    expect(await status("i")).toBe("applied");
    expect(canUndo(["i"])).toBe(true);
  });

  it("反映し直したあとに ⌘Z を続けても、本文と状態がそろう", async () => {
    await applyProposal(proposal(insert), ["i"]);
    await later();
    await undoProposal(["i"]);
    await later();
    await applyProposal(proposal(insert), ["i"]);
    for (const expected of [["pending", 2], ["applied", 3], ["pending", 2]] as const) {
      editor.undo();
      sync();
      expect([await status("i"), live().length]).toEqual([...expected]);
    }
  });

  it("続けて反映した 2 件が ⌘Z 1 回で戻ったら、2 件とも未決に戻る。やり直しも同じ", async () => {
    const plan = proposal(
      { id: "x", op: "replace", blockId: "a", before: "元", after: "AI 1" },
      { id: "y", op: "replace", blockId: "b", before: "次", after: "AI 2" },
    );
    await applyProposal(plan, ["x"]);
    await applyProposal(plan, ["y"]);
    editor.undo();
    sync();
    const open = live()[0] === "元" ? ["pending", "pending"] : ["applied", "pending"];
    expect([await status("x"), await status("y")]).toEqual(open);
    editor.redo();
    sync();
    expect([await status("x"), await status("y")]).toEqual(["applied", "applied"]);
  });

  it("別の案で、たまたま前と同じ中身になっても、反映済みのまま", async () => {
    await applyProposal(proposal({ id: "x", op: "replace", blockId: "a", before: "元", after: "AI" }), ["x"]);
    await applyProposal(proposal({ id: "y", op: "replace", blockId: "a", before: "AI", after: "元" }), ["y"]);
    sync();
    expect([await status("x"), await status("y")]).toEqual(["applied", "applied"]);
  });
});
