// 計算ブロックの書き戻し先の貼り替え。テンプレート・複製・コピペで表と計算を
// まとめて運んだとき、計算が元の表を指したまま残ると書き戻しが黙って止まる。

import { describe, it, expect, vi } from "vitest";
import {
  hasCalcTargetWithin,
  remapCalcTargetsInBlocks,
  remapCalcTargetsInEditor,
  remapCalcTargetsProp,
} from "./remap-targets";
import { parseCalcTargets } from "./writeback";

const targets = (o: Record<string, { tableBlockId: string; column: string }>) => JSON.stringify(o);

describe("remapCalcTargetsProp", () => {
  it("一緒に運ばれた表を指す書き戻し先だけを新しい id に貼り替える", () => {
    const raw = targets({
      mol: { tableBlockId: "t1", column: "mol" },
      g: { tableBlockId: "other", column: "投入量" },
    });
    const next = remapCalcTargetsProp(raw, new Map([["t1", "t1-new"]]));
    expect(parseCalcTargets(next!)).toEqual({
      mol: { tableBlockId: "t1-new", column: "mol" },
      g: { tableBlockId: "other", column: "投入量" },
    });
  });

  it("変化が無い・空・壊れた JSON は null（書き込みを省ける）", () => {
    const map = new Map([["t1", "t1-new"]]);
    expect(remapCalcTargetsProp(targets({ v: { tableBlockId: "x", column: "c" } }), map)).toBeNull();
    expect(remapCalcTargetsProp("", map)).toBeNull();
    expect(remapCalcTargetsProp("{broken", map)).toBeNull();
  });
});

describe("remapCalcTargetsInBlocks", () => {
  it("入れ子の計算ブロックもその場で貼り替える", () => {
    const blocks: any[] = [
      {
        id: "s1",
        type: "step",
        children: [
          { id: "c1", type: "calc", props: { source: "mol = 1", targets: targets({ mol: { tableBlockId: "t1", column: "mol" } }) }, children: [] },
        ],
      },
    ];
    remapCalcTargetsInBlocks(blocks, new Map([["t1", "t9"]]));
    expect(parseCalcTargets(blocks[0].children[0].props.targets).mol.tableBlockId).toBe("t9");
  });
});

describe("remapCalcTargetsInEditor", () => {
  it("新しく入った計算ブロックだけを書き換え、元のブロックには触らない", () => {
    const raw = targets({ mol: { tableBlockId: "t1", column: "mol" } });
    const blocks: Record<string, any> = {
      c1: { id: "c1", type: "calc", props: { targets: raw } },
      c2: { id: "c2", type: "calc", props: { targets: raw } },
      t2: { id: "t2", type: "table", props: {} },
    };
    const editor = { getBlock: (id: string) => blocks[id], updateBlock: vi.fn() };
    remapCalcTargetsInEditor(editor, new Map([["c1", "c2"], ["t1", "t2"]]));
    expect(editor.updateBlock).toHaveBeenCalledTimes(1);
    const [id, update] = editor.updateBlock.mock.calls[0];
    expect(id).toBe("c2");
    expect(parseCalcTargets(update.props.targets).mol.tableBlockId).toBe("t2");
  });

  it("表を一緒に運ばなかった計算は元の表を指したまま", () => {
    const raw = targets({ mol: { tableBlockId: "t1", column: "mol" } });
    const editor = { getBlock: () => ({ id: "c2", type: "calc", props: { targets: raw } }), updateBlock: vi.fn() };
    remapCalcTargetsInEditor(editor, new Map([["c1", "c2"]]));
    expect(editor.updateBlock).not.toHaveBeenCalled();
  });
});

describe("hasCalcTargetWithin", () => {
  const blocks: Record<string, any> = {
    t1: { id: "t1", type: "table" },
    c1: { id: "c1", type: "calc", props: { targets: targets({ mol: { tableBlockId: "t1", column: "mol" } }) } },
    p1: { id: "p1", type: "paragraph" },
  };
  const editor = { getBlock: (id: string) => blocks[id] };

  it("計算と書き戻し先の表が両方コピー範囲にあれば true", () => {
    expect(hasCalcTargetWithin(editor, ["t1", "c1"])).toBe(true);
  });

  it("計算だけ・表だけのコピーは false", () => {
    expect(hasCalcTargetWithin(editor, ["c1", "p1"])).toBe(false);
    expect(hasCalcTargetWithin(editor, ["t1", "p1"])).toBe(false);
  });
});

describe("チャートの参照先", () => {
  const config = JSON.stringify({ chartType: "line", series: [{ sourceBlockId: "c1", yColumn: "ZT" }, { sourceBlockId: "other", yColumn: "y" }, { sourceBlockId: "asset:f" }], future: 1 });
  const map = new Map([["c1", "c9"], ["h1", "h9"]]);

  it("一緒に運ばれた参照先だけを貼り替え、知らない項目と元のブロックには触らない", () => {
    const props = { config, sourceBlockId: "" };
    const blocks: any[] = [{ id: "h9", type: "chart", props }];
    remapCalcTargetsInBlocks(blocks, map);
    const next = JSON.parse(blocks[0].props.config);
    expect(next.series.map((s: any) => s.sourceBlockId)).toEqual(["c9", "other", "asset:f"]);
    expect(next.future).toBe(1);
    expect(props.config).toBe(config);
  });

  it("旧形式の参照先も貼り替え、壊れた設定はそのまま残す", () => {
    const blocks: any[] = [{ type: "chart", props: { config: "{broken", sourceBlockId: "c1" } }];
    remapCalcTargetsInBlocks(blocks, map);
    expect(blocks[0].props).toEqual({ config: "{broken", sourceBlockId: "c9" });
  });

  it("複製・コピペでも貼り替える。参照先を一緒にコピーしたときだけ id を運ぶ", () => {
    const blocks: Record<string, any> = { h1: { type: "chart", props: { config } }, h9: { type: "chart", props: { config } }, c1: { type: "calc", props: {} }, c9: { type: "calc", props: {} }, x: { type: "paragraph" } };
    const editor = { getBlock: (id: string) => blocks[id], updateBlock: vi.fn() };
    remapCalcTargetsInEditor(editor, map);
    expect(editor.updateBlock).toHaveBeenCalledTimes(1);
    expect(editor.updateBlock.mock.calls[0][0]).toBe("h9");
    // 対応がずれて、計算でも表でもないブロックに当たったら、元の参照先のままにする
    remapCalcTargetsInEditor(editor, new Map([["c1", "x"], ["h1", "h9"]]));
    expect(editor.updateBlock).toHaveBeenCalledTimes(1);
    expect(hasCalcTargetWithin(editor, ["c1", "h1"])).toBe(true);
    expect(hasCalcTargetWithin(editor, ["x", "h1"])).toBe(false);
  });
});
