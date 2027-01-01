// @vitest-environment jsdom
// 他のノートのステップから物を受け取る処理と、続きのページの候補を、実際のエディタで確かめる

import { afterEach, describe, expect, it, vi } from "vitest";
import { BlockNoteEditor, BlockNoteSchema, defaultBlockSpecs, defaultStyleSpecs } from "@blocknote/core";
import { inlineLabelStyleSpecs } from "../../features/inline-label/styles";
import type { BlockLink } from "../../features/block-link/link-types";
import type { AddLinkResult, LinkStore } from "../../features/block-link/store";
import {
  buildProcessEntry,
  collectCrossNoteOutputs,
  type ProcessIndex,
} from "../../features/network-graph/process-index";
import { PROCESS_INDEX_VERSION } from "../../features/network-graph/process-index-version";
import type { GraphiumDocument } from "../../lib/document-types";
import { normalizeTableRowIdentities } from "../../lib/table-row-identity";
import { StepBlock } from "./view";
import { computeStepFields } from "./step-fields";
import {
  getPageOrigin,
  handoffCandidates,
  receiveCrossNoteOutput,
  receivedRowIdentities,
  receivedRowsKey,
  setPageOrigin,
  subscribePageOrigin,
} from "./step-handoff";

const SOURCE = "note-source";
const HERE = "note-here";
const STAMP = "2026-12-24T09:00:00.000Z";

const text = (value: string) => ({ type: "text", text: value, styles: {} });
const table = (id: string, rows: string[][]) => ({
  id,
  type: "table",
  content: { type: "tableContent", rows: rows.map((r) => ({ cells: r.map((c) => [text(c)]) })) },
});
const step = (id: string, title: string, children: any[]) => ({ id, type: "step", content: [text(title)], children });

/** 元のノート: 「混合」（できたもの 1 つ）と「焼成」（できたものは引数どおり） */
function indexFor(
  fired: string[][],
  crossNoteLinks: Partial<BlockLink>[] = [],
  custom?: { children: any[]; labels: Record<string, string> },
): ProcessIndex {
  const doc = normalizeTableRowIdentities({
    version: 1,
    title: "合成（12/24）",
    pages: [
      {
        id: "main",
        title: "合成（12/24）",
        blocks: [
          step("mix", "混合", [table("mix-out", [["名前"], ["混合粉"]])]),
          step(
            "fire",
            "焼成",
            custom?.children ?? (fired.length > 1 ? [table("fire-out", fired)] : [{ id: "p", type: "paragraph", content: [] }]),
          ),
        ],
        labels: {
          "mix-out": "output",
          ...(custom?.labels ?? (fired.length > 1 ? { "fire-out": "output" } : {})),
        },
        provLinks: crossNoteLinks,
        knowledgeLinks: [],
      },
    ],
    createdAt: STAMP,
    modifiedAt: STAMP,
  } as unknown as GraphiumDocument);
  const entry = buildProcessEntry(SOURCE, doc, { modifiedTime: STAMP });
  return { version: PROCESS_INDEX_VERSION, updatedAt: STAMP, processes: entry ? [entry] : [] };
}

function linkStore(fail = false) {
  const store = {
    noteId: HERE as string | null,
    links: [] as BlockLink[],
    addLink: ((params: Parameters<LinkStore["addLink"]>[0]): AddLinkResult => {
      if (fail) return { error: "cycle_detected", link: null };
      const link = { id: `link-${store.links.length + 1}`, layer: "prov", ...params } as BlockLink;
      store.links = [...store.links, link];
      return { error: null, link };
    }) as LinkStore["addLink"],
    rewriteLinks: ((removeIds, add) => {
      store.links = [...store.links.filter((l) => !removeIds.includes(l.id)), ...add];
    }) as LinkStore["rewriteLinks"],
  };
  return store;
}

function setup() {
  const schema = BlockNoteSchema.create({
    blockSpecs: { ...defaultBlockSpecs, step: (StepBlock as any)() } as any,
    styleSpecs: { ...defaultStyleSpecs, ...inlineLabelStyleSpecs } as any,
  });
  const editor: any = BlockNoteEditor.create({
    schema,
    initialContent: [{ id: "first", type: "step", content: "", children: [{ type: "paragraph" }] }] as any,
  });
  editor.mount(document.createElement("div"));
  const labels = new Map<string, string>();
  const receive = (index: ProcessIndex, label: string, store: ReturnType<typeof linkStore>) =>
    receiveCrossNoteOutput({
      editor,
      stepBlockId: "first",
      output: collectCrossNoteOutputs(index).find((o) => o.label === label)!,
      processIndex: index,
      labels: () => labels,
      setLabel: (id, value) => labels.set(id, value),
      linkStore: store,
      nameColumn: "名前",
    });
  const fields = (store: ReturnType<typeof linkStore>) =>
    computeStepFields({
      doc: editor.document,
      labels,
      stepId: "first",
      receivedRows: receivedRowIdentities(store.links),
    });
  const tables = () => editor.document[0].children.filter((c: any) => c.type === "table");
  return { editor, labels, receive, fields, tables };
}

afterEach(() => setPageOrigin(HERE, null));

describe("receiveCrossNoteOutput", () => {
  it("使ったものの行として受け取り、選んだ時点の項目を写して、ノートをまたぐ線を張る", () => {
    const { receive, fields, tables, labels } = setup();
    const index = indexFor([["名前", "質量"], ["焼成粉末", "4.8 g"]]);
    const store = linkStore();

    expect(receive(index, "焼成粉末", store)).toBe("done");

    expect(tables()).toHaveLength(1);
    expect(labels.get(tables()[0].id)).toBe("material");
    const output = collectCrossNoteOutputs(index).find((o) => o.label === "焼成粉末")!;
    expect(store.links).toHaveLength(1);
    expect(store.links[0]).toMatchObject({
      sourceBlockId: "first",
      targetBlockId: "fire",
      targetNoteId: SOURCE,
      targetEntityId: output.entityIdentity,
      targetEntityLabel: "焼成粉末",
      targetNoteTitle: "合成（12/24）",
      targetStepTitle: "焼成",
      type: "informed_by",
      createdBy: "human",
    });
    // 受け取った行は、欄の「使ったもの」に出る（表は隠れる）
    const f = fields(store);
    expect(f.hiddenTableIds).toEqual([tables()[0].id]);
    expect(f.used.map((r) => [r.name, r.received, r.extras.map((e) => `${e.name}=${e.value}`)])).toEqual([
      ["焼成粉末", { rowIdentity: store.links[0].sourceEntityId, broken: false }, ["質量=4.8 g"]],
    ]);
  });

  it("2 つ受け取ると、同じ表の 2 行になる", () => {
    const { receive, fields, tables } = setup();
    const index = indexFor([["名前"], ["焼成粉末"], ["重量変化の記録"]]);
    const store = linkStore();
    expect(receive(index, "焼成粉末", store)).toBe("done");
    expect(receive(index, "重量変化の記録", store)).toBe("done");
    expect(tables()).toHaveLength(1);
    expect(fields(store).used.map((r) => [r.name, !!r.received])).toEqual([
      ["焼成粉末", true],
      ["重量変化の記録", true],
    ]);
  });

  it("受け取るとノートどうしが輪になるときは、何も変えない", () => {
    const { editor, receive, tables } = setup();
    // 元のノートが、既にこのノートから受け取っている
    const index = indexFor(
      [["名前"], ["焼成粉末"]],
      [{ id: "back", sourceBlockId: "mix", targetBlockId: "first", targetNoteId: HERE, type: "informed_by", layer: "prov", createdBy: "human" }],
    );
    const store = linkStore();
    const before = JSON.stringify(editor.document);
    expect(receive(index, "焼成粉末", store)).toBe("cycle");
    expect(store.links).toEqual([]);
    expect(tables()).toHaveLength(0);
    expect(JSON.stringify(editor.document)).toBe(before);
  });

  it("線を張れなかったら、足した行を戻す", () => {
    const { receive, tables, fields } = setup();
    const index = indexFor([["名前"], ["焼成粉末"]]);
    const store = linkStore(true);
    expect(receive(index, "焼成粉末", store)).toBe("failed");
    expect(store.links).toEqual([]);
    expect(fields(store).used).toEqual([]);
    expect(tables().flatMap((t: any) => t.content.rows.slice(1))).toEqual([]);
  });
});

describe("handoffCandidates", () => {
  const origin = { noteId: SOURCE, stepId: "fire" };

  it("元のステップのできたものを、まだ受け取っていない分だけ返す", () => {
    const { receive } = setup();
    const index = indexFor([["名前"], ["焼成粉末"], ["重量変化の記録"]]);
    const store = linkStore();
    expect(handoffCandidates(index, origin, store.links, "first").map((o) => o.label)).toEqual([
      "焼成粉末",
      "重量変化の記録",
    ]);
    receive(index, "焼成粉末", store);
    expect(handoffCandidates(index, origin, store.links, "first").map((o) => o.label)).toEqual(["重量変化の記録"]);
    // 別のステップが受け取った分は、このステップの候補から外さない
    expect(handoffCandidates(index, origin, store.links, "second").map((o) => o.label)).toEqual([
      "焼成粉末",
      "重量変化の記録",
    ]);
    receive(index, "重量変化の記録", store);
    expect(handoffCandidates(index, origin, store.links, "first")).toEqual([]);
  });

  it("元のステップにできたものが無い・元が分からないときは空", () => {
    const none = indexFor([["名前"]]);
    expect(handoffCandidates(none, origin, [], "first")).toEqual([]);
    const index = indexFor([["名前"], ["焼成粉末"]]);
    expect(handoffCandidates(index, null, [], "first")).toEqual([]);
    expect(handoffCandidates(null, origin, [], "first")).toEqual([]);
    // 行の無い表・空の段落に印が付いていても、名前が無いので出さない
    const unnamed = indexFor([["名前"]], [], {
      children: [table("0b6f2c1e-aaaa-4bbb-8ccc-1234567890ab", [["名前"]]), { id: "empty-out", type: "paragraph", content: [] }],
      labels: { "0b6f2c1e-aaaa-4bbb-8ccc-1234567890ab": "output", "empty-out": "output" },
    });
    expect(collectCrossNoteOutputs(unnamed).filter((o) => o.stepId === "fire").length).toBeGreaterThan(0);
    expect(handoffCandidates(unnamed, origin, [], "first")).toEqual([]);
    // 元のノートの、別のステップのできたものは出さない
    expect(handoffCandidates(index, { noteId: SOURCE, stepId: "missing" }, [], "first")).toEqual([]);
    expect(handoffCandidates(index, { noteId: "other", stepId: "fire" }, [], "first")).toEqual([]);
  });
});

describe("続きのページの元（保存しない）", () => {
  it("覚えて、忘れる。変わったときだけ知らせる", () => {
    const listener = vi.fn();
    const stop = subscribePageOrigin(listener);
    expect(getPageOrigin(HERE)).toBeNull();
    setPageOrigin(HERE, null);
    expect(listener).not.toHaveBeenCalled();

    const origin = { noteId: SOURCE, stepId: "fire" };
    setPageOrigin(HERE, origin);
    expect(getPageOrigin(HERE)).toBe(origin);
    expect(getPageOrigin("another")).toBeNull();
    expect(getPageOrigin(null)).toBeNull();
    expect(listener).toHaveBeenCalledTimes(1);

    setPageOrigin(HERE, null);
    expect(getPageOrigin(HERE)).toBeNull();
    expect(listener).toHaveBeenCalledTimes(2);
    stop();
    setPageOrigin(HERE, origin);
    expect(listener).toHaveBeenCalledTimes(2);
  });
});

describe("receivedRowIdentities", () => {
  it("他のノートから受け取った行だけを拾う", () => {
    const link = (extra: Partial<BlockLink>): BlockLink =>
      ({ id: "x", sourceBlockId: "s", targetBlockId: "t", type: "informed_by", layer: "prov", createdBy: "human", ...extra }) as BlockLink;
    const rows = receivedRowIdentities([
      link({ targetNoteId: SOURCE, sourceEntityId: "row_a" }),
      // 同じノートの中の線
      link({ sourceEntityId: "row_b" }),
      // 行を持たない線
      link({ targetNoteId: SOURCE }),
      // 知識の参照
      link({ type: "references" as BlockLink["type"], targetNoteId: SOURCE, sourceEntityId: "row_c" }),
    ]);
    expect([...rows]).toEqual(["row_a"]);
  });

  it("同じリンクの配列からは作り直さない。鍵は並びによらない", () => {
    const link = (row: string): BlockLink =>
      ({ id: row, sourceBlockId: "s", targetBlockId: "t", type: "informed_by", layer: "prov", createdBy: "human", targetNoteId: SOURCE, sourceEntityId: row }) as BlockLink;
    const links = [link("row_b"), link("row_a")];
    expect(receivedRowIdentities(links)).toBe(receivedRowIdentities(links));
    expect(receivedRowsKey(receivedRowIdentities(links))).toBe("row_a\nrow_b");
    expect(receivedRowsKey(receivedRowIdentities([...links].reverse()))).toBe("row_a\nrow_b");
    expect(receivedRowsKey(receivedRowIdentities([]))).toBe("");
  });
});

describe("同じノートを主と横で開いているときの受け口", () => {
  it("登録の順番によらず主を使い、横を閉じても主が残る", async () => {
    const m = await import("./step-handoff");
    const main = () => {};
    const peek = () => {};
    m.setSplitNoteFn("n1", main);
    m.setSplitNoteFn("n1", peek, "peek");
    expect(m.getSplitNoteFn("n1")).toBe(main);
    m.setSplitNoteFn("n1", null, "peek");
    expect(m.getSplitNoteFn("n1")).toBe(main);
    m.setSplitNoteFn("n1", peek, "peek");
    m.setSplitNoteFn("n1", null);
    expect(m.getSplitNoteFn("n1")).toBe(peek);
    m.setSplitNoteFn("n1", null, "peek");
    expect(m.getSplitNoteFn("n1")).toBeNull();

    m.setNoteDerivations("n1", [{ stepId: "s", noteId: "a", title: "A" }]);
    m.setNoteDerivations("n1", [{ stepId: "s", noteId: "b", title: "B" }], "peek");
    m.setNoteDerivations("n1", null, "peek");
    expect(m.getNoteDerivations("n1").map((d) => d.noteId)).toEqual(["a"]);
    m.setNoteDerivations("n1", null);
    expect(m.getNoteDerivations("n1")).toEqual([]);
  });
});
