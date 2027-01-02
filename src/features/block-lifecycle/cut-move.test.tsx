// @vitest-environment jsdom
// 切り取り → 貼り付けで、表の名前・列の設定・画像のラベル・前のステップへの線を移した先へ付け直す。
// 切り取りと貼り付けは実物の BlockNote を通し、付け直しはアプリと同じ順序で呼ぶ。
import { act, cleanup } from "@testing-library/react";
import { NodeSelection } from "prosemirror-state";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("react-pdf", () => ({ Document: () => null, Page: () => null, pdfjs: { GlobalWorkerOptions: {} } }));
vi.mock("../../lib/pdfjs-config", () => ({}));

import { mount, setupClipDom, flat, fire, store } from "./editor-clip.test-helpers";
import {
  applyClipboardPayload,
  buildClipboardPayload,
  computeIdMap,
  flattenBlockIds,
  readClipboardPayload,
} from "./clipboard";
import { applyCutMove } from "./cut-move";
import { createCutListener } from "../block-link/mention-paste";
import type { BlockLink } from "../block-link/link-types";
import type { TableMeta, MediaInlineLabel } from "../../lib/document-types";

beforeAll(() => {
  setupClipDom();
  (globalThis as any).CSS ??= { escape: (v: string) => v };
});
afterEach(cleanup);

const t = (text: string) => ({ type: "text", text, styles: {} });
const docBlocks = () => [
  { id: "s0", type: "step", content: [t("前の手順")], children: [{ id: "x", type: "paragraph", content: [t("a")] }] },
  {
    id: "s1",
    type: "step",
    content: [t("焼成")],
    children: [
      {
        id: "tb",
        type: "table",
        content: { type: "tableContent", rows: [{ cells: [[t("試料")], [t("質量")]] }, { cells: [[t("A")], [t("2")]] }] },
      },
    ],
  },
  { id: "s2", type: "step", content: [t("次の手順")], children: [{ id: "y", type: "paragraph", content: [t("b")] }] },
  { id: "end", type: "paragraph", content: [] },
];

const link = (id: string, sourceBlockId: string, targetBlockId: string, extra: Partial<BlockLink> = {}): BlockLink => ({
  id,
  sourceBlockId,
  targetBlockId,
  type: "informed_by",
  layer: "prov",
  createdBy: "human",
  ...extra,
});

async function setup() {
  const editor = await mount(true, docBlocks());
  const labels: Record<string, string> = { tb: "material", s1: "step" };
  const links: BlockLink[] = [
    link("in", "s1", "s0"),
    link("out", "s2", "s1"),
    link("cross", "s1", "other-step", { targetNoteId: "n2", sourceEntityId: "row_1" }),
  ];
  const metas: Record<string, TableMeta> = { tb: { caption: "配合表", columns: { 質量: ["protected"] as any } } };
  const media: Record<string, MediaInlineLabel> = { tb: { label: "material", entityId: "ent_material_m" } };
  const data = store();

  const build = () =>
    buildClipboardPayload({
      blockIds: flattenBlockIds([editor.getBlock("s1")]),
      getLabel: (id) => labels[id],
      getAttributes: () => undefined,
      allLinks: links,
      getType: (id) => editor.getBlock(id)?.type,
      move: { noteId: "n1", getTableMeta: (id) => metas[id], getMediaLabel: (id) => media[id] },
    });

  const cut = async () => {
    const view = editor.prosemirrorView;
    let pos = -1;
    view.state.doc.descendants((node: any, p: number) => {
      if (node.type.name === "blockContainer" && node.attrs.id === "s1") pos = p;
    });
    await act(async () => {
      view.dispatch(view.state.tr.setSelection(NodeSelection.create(view.state.doc, pos)));
    });
    // 切り取りで本文が変わると、画面の描き直しでリスナーが付け替わる（note-app・サイドピークと同じ動き）
    let listener = createCutListener(build);
    view.dom.addEventListener("cut", listener, true);
    const stop = editor.onChange(() => {
      view.dom.removeEventListener("cut", listener, true);
      listener = createCutListener(build);
      view.dom.addEventListener("cut", listener, true);
    });
    await act(async () => {
      fire(editor, "cut", "clipboardData", data);
    });
    stop?.();
    view.dom.removeEventListener("cut", listener, true);
  };

  const paste = async (noteId = "n1") => {
    const payload = readClipboardPayload(data as any)!;
    const before = new Set(flattenBlockIds(editor.document));
    await act(async () => {
      editor.setTextCursorPosition(editor.document[editor.document.length - 1].id, "end");
      fire(editor, "paste", "clipboardData", data);
    });
    const newIds = flattenBlockIds(editor.document).filter((id) => !before.has(id));
    const idMap = computeIdMap(payload.blockIds, newIds, {
      old: payload.blockTypes,
      new: newIds.map((id) => editor.getBlock(id)?.type),
    });
    applyClipboardPayload(idMap, payload, {
      setLabel: (id, label) => void (labels[id] = label!),
      setAttributes: () => {},
      addLink: (p) => void links.push(link(`p${links.length}`, p.sourceBlockId, p.targetBlockId)),
    });
    const kept = applyCutMove(editor, payload, idMap, {
      noteId,
      getAllLinks: () => links,
      addLink: (l) => void links.push({ id: `m${links.length}`, ...l }),
      setTableMeta: (id, meta) => void (metas[id] = meta),
      setMediaLabel: (id, entry) => void (media[id] = entry),
    });
    return { idMap, kept, newIds };
  };
  return { editor, labels, links, metas, media, cut, paste };
}

const newLinks = (links: BlockLink[]) =>
  links.slice(3).map((l) => [l.sourceBlockId, l.targetBlockId, l.targetNoteId ?? null, l.sourceEntityId ?? null]);

describe("切り取って移す", () => {
  it("ラベル・表の名前と列の設定・画像のラベル・外との線を移した先へ付け直す", async () => {
    const s = await setup();
    await s.cut();
    expect(s.editor.getBlock("s1")).toBeUndefined();
    const { idMap, kept } = await s.paste();
    const s1 = idMap.get("s1")!;
    const tb = idMap.get("tb")!;
    expect(s.editor.getBlock(s1)?.type).toBe("step");
    expect(s.labels[tb]).toBe("material");
    expect(s.metas[tb]).toEqual(s.metas.tb);
    expect(s.media[tb]).toEqual(s.media.tb);
    expect([...kept.keys()]).toEqual(["ent_material_m"]);
    expect(newLinks(s.links)).toEqual([
      [s1, "s0", null, null],
      ["s2", s1, null, null],
      [s1, "other-step", "n2", "row_1"],
    ]);
  });

  it("2 回目の貼り付けはコピーと同じ（外との線を二重にしない）", async () => {
    const s = await setup();
    await s.cut();
    await s.paste();
    const count = s.links.length;
    const second = await s.paste();
    expect(second.newIds.length).toBeGreaterThan(0);
    expect(s.links.length).toBe(count);
    expect(s.metas[second.idMap.get("tb")!]).toBeUndefined();
  });

  it("別のノートへ貼ったときは、そのノートに無いブロックへの線を作らない", async () => {
    const s = await setup();
    await s.cut();
    await act(async () => {
      s.editor.removeBlocks(["s0", "s2"]);
    });
    const { idMap } = await s.paste("another");
    expect(newLinks(s.links)).toEqual([]);
    expect(s.metas[idMap.get("tb")!]?.caption).toBe("配合表");
  });

  it("切り取りを取り消して元が戻っていれば、コピーと同じ", async () => {
    const s = await setup();
    await s.cut();
    await act(async () => {
      s.editor.undo();
    });
    const count = s.links.length;
    await s.paste();
    expect(s.links.length).toBe(count);
  });
});
