// ──────────────────────────────────────────────
// label-auto の自動ラベル設定ロジックの単体テスト
//
// setupLabelAutoAssign が返す onDocChange を直接呼び、
// エディタの onChange 経路（メインエディタ・サイドピーク双方）が
// 依存する挙動を固定する:
//   1. 箇条書き Enter → 継承対象ラベルを次行へ継承
//   2. free ラベルは継承しない
//   3. インデント → material/tool/output を attribute に変換
//   4. ブロック削除 → 孤立ラベルをクリーンアップ
//   5. 先頭 Enter（分割）→ ラベルを新ブロックへ転送
// ──────────────────────────────────────────────

import { describe, it, expect } from "vitest";
import { setupLabelAutoAssign } from "./label-auto";
import type { LabelStore } from "./store";
import type { LinkStore } from "../block-link/store";
import type { BlockLink } from "../block-link/link-types";

/** setLabel を即時にマップへ反映する同期フェイクストア（React state を介さず検証する） */
function makeLabelStore(): LabelStore {
  const labels = new Map<string, string>();
  const attributes = new Map<string, any>();
  const store: Partial<LabelStore> = {
    labels,
    attributes,
    setLabel: (blockId, label) => {
      if (label === null) labels.delete(blockId);
      else labels.set(blockId, label);
    },
    getLabel: (blockId) => labels.get(blockId),
    setAttributes: (blockId, attrs) => {
      attributes.set(blockId, { ...(attributes.get(blockId) ?? {}), ...attrs });
    },
    getAttributes: (blockId) => attributes.get(blockId),
    getSnapshot: () => ({
      labels: Array.from(labels.entries()),
      attributes: Array.from(attributes.entries()),
    }),
    restoreSnapshot: () => {},
  };
  return store as LabelStore;
}

/** テキスト有無で content を切り替える箇条書きブロック */
function bullet(id: string, text: string) {
  return {
    id,
    type: "bulletListItem",
    content: text ? [{ type: "text", text }] : [],
    children: [] as any[],
  };
}

/** editor.document を差し替え可能な最小フェイクエディタ */
function makeEditor(doc: any[]) {
  return { document: doc };
}

describe("setupLabelAutoAssign", () => {
  it("消したブロックが同じ id で戻る（取り消し・やり直し）とラベルも戻る。呼び直しをまたいでも", () => {
    const store = makeLabelStore();
    const block = { id: "t", type: "table", children: [] as any[] };
    const editor = makeEditor([block]);
    store.setLabel("t", "tool");
    const first = setupLabelAutoAssign(editor, store);
    editor.document = [];
    first();
    expect(store.labels.has("t")).toBe(false);
    // ストアが変わると呼び直される
    const second = setupLabelAutoAssign(editor, store);
    editor.document = [block];
    second();
    expect(store.labels.get("t")).toBe("tool");
  });

  it("消したステップが戻ると、前後とのつながりも戻る。相手がまだ無ければ、相手が戻ってから", () => {
    const store = makeLabelStore();
    const link = (id: string, sourceBlockId: string, targetBlockId: string) =>
      ({ id, sourceBlockId, targetBlockId, type: "informed_by", layer: "prov", createdBy: "human" }) as BlockLink;
    const all = [link("ab", "b", "a"), link("bc", "c", "b")];
    let links = all;
    const linkStore = {
      get links() { return links; },
      removeLinksForBlock: (id: string) => { links = links.filter((l) => l.sourceBlockId !== id && l.targetBlockId !== id); },
      rewriteLinks: (_: readonly string[], add: readonly BlockLink[]) => { links = [...links, ...add]; },
    } as unknown as LinkStore;
    const [a, b, c] = ["a", "b", "c"].map((id) => ({ id, type: "step", children: [] as any[] }));
    const editor = makeEditor([a, b, c]);
    const onChange = setupLabelAutoAssign(editor, store, linkStore);
    const show = (doc: any[]) => { editor.document = doc; onChange(); return links.map((l) => l.id).sort(); };

    expect(show([a, c])).toEqual([]);
    expect(show([a, b, c])).toEqual(["ab", "bc"]);
    // 2 つを別々に消して、片方だけ戻したとき
    show([a, c]);
    show([a]);
    expect(show([a, b])).toEqual(["ab"]);
    expect(show([a, b, c])).toEqual(["ab", "bc"]);
    // もう一度消しても、やり直しでも二重にならない
    show([c]);
    expect(show([a, b, c])).toEqual(["ab", "bc"]);
  });

  it("継承対象ラベル(material)が付いた箇条書きで Enter すると次の空行に継承される", () => {
    const store = makeLabelStore();
    const a = bullet("a", "銅板");
    const editor = makeEditor([a]);
    const onChange = setupLabelAutoAssign(editor, store);

    // A に material を付与済みの状態から Enter → 空の B が追加された
    store.setLabel("a", "material");
    editor.document = [a, bullet("b", "")];
    onChange();

    expect(store.labels.get("b")).toBe("material");
  });

  it("free ラベル(目的)は継承しない", () => {
    const store = makeLabelStore();
    const a = bullet("a", "銅板");
    const editor = makeEditor([a]);
    const onChange = setupLabelAutoAssign(editor, store);

    store.setLabel("a", "goal"); // free ラベル（INHERITABLE_LABELS に含まれない）
    editor.document = [a, bullet("b", "")];
    onChange();

    expect(store.labels.has("b")).toBe(false);
  });

  it("material 箇条書きをインデントすると attribute に変わる", () => {
    const store = makeLabelStore();
    // depth 0 の A（親）と、後で depth を上げる B
    const parent = bullet("parent", "手順");
    const child = bullet("child", "銅板");
    parent.children = [];
    const editor = makeEditor([parent, child]);
    const onChange = setupLabelAutoAssign(editor, store);

    store.setLabel("child", "material");
    // child を parent の子（depth 1）に移動 = インデント
    parent.children = [child];
    editor.document = [parent];
    onChange();

    expect(store.labels.get("child")).toBe("attribute");
  });

  it("ブロックを削除すると孤立ラベルがクリーンアップされる", () => {
    const store = makeLabelStore();
    const a = bullet("a", "銅板");
    const b = bullet("b", "鉄板");
    const editor = makeEditor([a, b]);
    const onChange = setupLabelAutoAssign(editor, store);

    store.setLabel("a", "material");
    store.setLabel("b", "goal");
    // A を削除
    editor.document = [b];
    onChange();

    expect(store.labels.has("a")).toBe(false);
    expect(store.labels.get("b")).toBe("goal");
  });

  it("先頭 Enter でブロックが分割されるとラベルが新ブロックへ転送される", () => {
    const store = makeLabelStore();
    const a = bullet("a", "銅板");
    const editor = makeEditor([a]);
    const onChange = setupLabelAutoAssign(editor, store);

    store.setLabel("a", "material");
    // 先頭で Enter: A が空になり、コンテンツを持つ新ブロック B が直後に入る
    editor.document = [bullet("a", ""), bullet("b", "銅板")];
    onChange();

    expect(store.labels.has("a")).toBe(false);
    expect(store.labels.get("b")).toBe("material");
  });

  it("表の後ろに現れた行には、表のラベルを引き継がない", () => {
    const store = makeLabelStore();
    const table = { id: "t", type: "table", children: [] as any[] };
    const editor = makeEditor([table]);
    const onChange = setupLabelAutoAssign(editor, store);

    store.setLabel("t", "output");
    editor.document = [table, { id: "p", type: "paragraph", content: [{ type: "text", text: "気づき" }], children: [] }];
    onChange();

    expect(store.labels.has("p")).toBe(false);
  });

  it("1 つのブロックの中に子が 13 万個あっても落ちない", () => {
    const store = makeLabelStore();
    const parent = { ...bullet("a", "親"), children: Array.from({ length: 130_000 }, (_, i) => bullet(`c${i}`, "子")) };
    const onChange = setupLabelAutoAssign(makeEditor([parent]), store);
    expect(() => onChange()).not.toThrow();
  });
});
