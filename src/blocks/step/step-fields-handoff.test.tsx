// @vitest-environment jsdom
// 欄の「使ったもの」に出る、続きのページの候補と、受け取った物

import { afterEach, describe, expect, it } from "vitest";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { BlockNoteEditor, BlockNoteSchema, defaultBlockSpecs, defaultStyleSpecs } from "@blocknote/core";
import type { BlockLink } from "../../features/block-link/link-types";
import { LinkStoreProvider, useLinkStore } from "../../features/block-link/store";
import { LabelStoreProvider, ProvLabelsEnabledProvider } from "../../features/context-label/store";
import { inlineLabelStyleSpecs } from "../../features/inline-label/styles";
import {
  buildProcessEntry,
  clearLatestProcessIndex,
  setLatestProcessIndex,
} from "../../features/network-graph/process-index";
import { PROCESS_INDEX_VERSION } from "../../features/network-graph/process-index-version";
import type { GraphiumDocument } from "../../lib/document-types";
import { normalizeTableRowIdentities } from "../../lib/table-row-identity";
import { StepFieldsView } from "./step-fields-view";
import { setPageOrigin } from "./step-handoff";
import { StepBlock } from "./view";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const SOURCE = "note-source";
const HERE = "note-here";
const STAMP = "2026-12-24T09:00:00.000Z";

const text = (value: string) => ({ type: "text", text: value, styles: {} });
const table = (id: string, rows: string[][]) => ({
  id,
  type: "table",
  content: { type: "tableContent", rows: rows.map((r) => ({ cells: r.map((c) => [text(c)]) })) },
});

/** 元のノートのステップ「焼成」に、できたものを書いておく */
function publishSource(outputs: string[][]) {
  const doc = normalizeTableRowIdentities({
    version: 1,
    title: "合成（12/24）",
    pages: [
      {
        id: "main",
        title: "合成（12/24）",
        blocks: [{ id: "fire", type: "step", content: [text("焼成")], children: [table("fire-out", outputs)] }],
        labels: { "fire-out": "output" },
        provLinks: [],
        knowledgeLinks: [],
      },
    ],
    createdAt: STAMP,
    modifiedAt: STAMP,
  } as unknown as GraphiumDocument);
  const entry = buildProcessEntry(SOURCE, doc, { modifiedTime: STAMP });
  setLatestProcessIndex({ version: PROCESS_INDEX_VERSION, updatedAt: STAMP, processes: entry ? [entry] : [] });
}

function setup(steps: string[] = ["first"]) {
  const schema = BlockNoteSchema.create({
    blockSpecs: { ...defaultBlockSpecs, step: (StepBlock as any)() } as any,
    styleSpecs: { ...defaultStyleSpecs, ...inlineLabelStyleSpecs } as any,
  });
  const editor: any = BlockNoteEditor.create({
    schema,
    initialContent: steps.map((id) => ({ id, type: "step", content: "", children: [{ type: "paragraph" }] })) as any,
  });
  editor.mount(document.createElement("div"));
  const seen: { links: BlockLink[] } = { links: [] };
  function Probe() {
    seen.links = useLinkStore().links;
    return null;
  }
  const view = render(
    <ProvLabelsEnabledProvider enabled>
      <LabelStoreProvider>
        <LinkStoreProvider noteId={HERE}>
          <Probe />
          {steps.map((id) => (
            <div key={id} data-step={id}>
              <StepFieldsView editor={editor} stepId={id} />
            </div>
          ))}
        </LinkStoreProvider>
      </LabelStoreProvider>
    </ProvLabelsEnabledProvider>,
  );
  const within = (id: string) => view.container.querySelector<HTMLElement>(`[data-step="${id}"]`)!;
  const candidates = (id = "first") =>
    [...within(id).querySelectorAll<HTMLElement>("[data-step-candidate]")].map((b) => b.dataset.stepCandidate);
  const received = (id = "first") => [...within(id).querySelectorAll<HTMLElement>(".gph-step-received")];
  const tables = () => editor.document[0].children.filter((c: any) => c.type === "table");
  return { editor, view, within, candidates, received, tables, seen };
}

afterEach(() => {
  cleanup();
  clearLatestProcessIndex();
  setPageOrigin(HERE, null);
});

describe("続きのページの候補", () => {
  it("元のステップのできたものを候補に出し、押した物だけ受け取る。外すと候補に戻る", () => {
    publishSource([["名前"], ["焼成粉末"], ["重量変化の記録"]]);
    setPageOrigin(HERE, { noteId: SOURCE, stepId: "fire" });
    const { within, candidates, received, tables, seen } = setup();
    expect(candidates()).toEqual(["焼成粉末", "重量変化の記録"]);
    expect(received()).toEqual([]);

    fireEvent.click(within("first").querySelector('[data-step-candidate="焼成粉末"]')!);

    expect(candidates()).toEqual(["重量変化の記録"]);
    expect(received().map((e) => e.textContent)).toEqual(["焼成粉末"]);
    expect(seen.links).toHaveLength(1);
    expect(seen.links[0]).toMatchObject({ sourceBlockId: "first", targetNoteId: SOURCE, targetBlockId: "fire" });
    // 表の行と同じ行 ID・同じリンクの色を持つ（押すと元のノートが開く処理の手がかり）
    const name = received()[0];
    expect(name.dataset.rowIdentity).toBe(seen.links[0].sourceEntityId);
    expect(name.dataset.styleType).toBe("textColor");
    expect(name.dataset.value).toBe("blue");
    expect(name.dataset.tooltip).toBe("← 合成（12/24） › 焼成");
    // 名前は元に従うので、欄では直せない（直すボタンにしない）
    expect(name.closest("button")).toBeNull();
    expect(tables()).toHaveLength(1);

    // 外すと、行と線の両方が消えて、候補に戻る
    fireEvent.click(within("first").querySelector(".gph-step-remove")!);
    expect(received()).toEqual([]);
    expect(seen.links).toEqual([]);
    expect(tables()).toHaveLength(0);
    expect(candidates()).toEqual(["焼成粉末", "重量変化の記録"]);
  });

  it("受け取った物を外して ⌘Z で戻すと、元のノートとの線も戻る。やり直すとまた外れる", () => {
    publishSource([["名前"], ["焼成粉末"]]);
    setPageOrigin(HERE, { noteId: SOURCE, stepId: "fire" });
    const { editor, within, received, seen } = setup();
    fireEvent.click(within("first").querySelector('[data-step-candidate="焼成粉末"]')!);
    const before = seen.links;
    fireEvent.click(within("first").querySelector(".gph-step-remove")!);
    expect(seen.links).toEqual([]);
    act(() => void editor.undo());
    expect(seen.links).toEqual(before);
    expect(received().map((e) => e.textContent)).toEqual(["焼成粉末"]);
    act(() => void editor.redo());
    expect(seen.links).toEqual([]);
  });

  it("受け取ってすぐ ⌘Z で戻すと、線も残らない。やり直すと線も付く", () => {
    publishSource([["名前"], ["焼成粉末"]]);
    setPageOrigin(HERE, { noteId: SOURCE, stepId: "fire" });
    const { editor, within, received, seen } = setup();
    fireEvent.click(within("first").querySelector('[data-step-candidate="焼成粉末"]')!);
    const links = seen.links;
    expect(links).toHaveLength(1);
    act(() => void editor.undo());
    expect(received()).toEqual([]);
    expect(seen.links).toEqual([]);
    act(() => void editor.redo());
    expect(received()).toHaveLength(1);
    expect(seen.links).toEqual(links);
  });

  it("続けて 2 つ受け取っても、⌘Z 2 回で線が 2 本とも消える", async () => {
    publishSource([["名前"], ["焼成粉末"], ["重量変化の記録"]]);
    setPageOrigin(HERE, { noteId: SOURCE, stepId: "fire" });
    const { editor, within, received, seen } = setup();
    for (const name of ["焼成粉末", "重量変化の記録"]) {
      fireEvent.click(within("first").querySelector(`[data-step-candidate="${name}"]`)!);
      await act(() => new Promise((r) => setTimeout(r, 560)));
    }
    expect(seen.links).toHaveLength(2);
    act(() => void editor.undo());
    expect([received().length, seen.links.length]).toEqual([1, 1]);
    act(() => void editor.undo());
    expect([received().length, seen.links.length]).toEqual([0, 0]);
  });

  it("候補を出すのは、ステップから作ったページの最初のステップだけ", () => {
    publishSource([["名前"], ["焼成粉末"]]);
    // 元を覚えていないページには出さない
    const plain = setup();
    expect(plain.candidates()).toEqual([]);
    cleanup();

    setPageOrigin(HERE, { noteId: SOURCE, stepId: "fire" });
    const { candidates } = setup(["first", "second"]);
    expect(candidates("first")).toEqual(["焼成粉末"]);
    expect(candidates("second")).toEqual([]);
  });

  it("元のステップにできたものが無ければ、何も出さない", () => {
    // 行の無い表だけがある（来歴の生成は、名前の代わりにブロックの ID を持つ物にする）
    publishSource([["名前"]]);
    setPageOrigin(HERE, { noteId: SOURCE, stepId: "fire" });
    const { candidates, within } = setup();
    expect(candidates()).toEqual([]);
    // 足すボタンは今までどおり
    expect(within("first").querySelectorAll(".gph-step-add").length).toBeGreaterThan(0);
  });
});
