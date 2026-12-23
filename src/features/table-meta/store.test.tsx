// @vitest-environment jsdom
// テーブル注釈ストアのテスト。dataTableBlockIds の参照同値・restore によるリセットを検証する。

import { describe, expect, it } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { TableMetaStoreProvider, useTableMetaStore } from "./store";

// React 18 の act() 警告を抑止（テストランナーが act 環境であることを明示）
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function setup() {
  return renderHook(() => useTableMetaStore(), {
    wrapper: ({ children }) => <TableMetaStoreProvider>{children}</TableMetaStoreProvider>,
  });
}

describe("TableMetaStoreProvider / dataTableBlockIds", () => {
  it("既定は null", () => {
    const { result } = setup();
    expect(result.current.dataTableBlockIds).toBeNull();
  });

  it("setDataTableBlockIds で反映される", () => {
    const { result } = setup();
    act(() => {
      result.current.setDataTableBlockIds(["a"]);
    });
    expect(result.current.dataTableBlockIds).toEqual(["a"]);
  });

  it("同じ中身の配列を再度渡しても参照が変わらない（無駄な再評価を起こさない）", () => {
    const { result } = setup();
    act(() => {
      result.current.setDataTableBlockIds(["a", "b"]);
    });
    const first = result.current.dataTableBlockIds;
    act(() => {
      // 別のインスタンスだが中身は同じ配列
      result.current.setDataTableBlockIds(["a", "b"]);
    });
    expect(result.current.dataTableBlockIds).toBe(first);
  });

  it("restore すると null に戻る（ノートをまたいで前のノートの配布を残さない）", () => {
    const { result } = setup();
    act(() => {
      result.current.setDataTableBlockIds(["a"]);
    });
    expect(result.current.dataTableBlockIds).toEqual(["a"]);
    act(() => {
      result.current.restore(undefined);
    });
    expect(result.current.dataTableBlockIds).toBeNull();
  });
});

describe("TableMetaStoreProvider / setEdgeLabel", () => {
  it("工程の組に線の名前を書き、空文字で外す。空になったら edgeLabels ごと落とす", () => {
    const { result } = setup();
    act(() => {
      result.current.setEdgeLabel("t1", "焼成", "合成", " 反応 ");
    });
    expect(result.current.getSnapshot().t1?.edgeLabels).toEqual({ 焼成: { 合成: "反応" } });
    act(() => {
      result.current.setEdgeLabel("t1", "焼成", "洗浄", "生成物");
    });
    expect(result.current.getSnapshot().t1?.edgeLabels).toEqual({ 焼成: { 合成: "反応", 洗浄: "生成物" } });
    act(() => {
      result.current.setEdgeLabel("t1", "焼成", "合成", "");
      result.current.setEdgeLabel("t1", "焼成", "洗浄", "  ");
    });
    // 他に何も無い表なら、注釈ごと消える
    expect(result.current.getSnapshot().t1).toBeUndefined();
  });
});

describe("TableMetaStoreProvider / renameColumn", () => {
  it("列名のキーを付け替える（ふるまいはそのまま）", () => {
    const { result } = setup();
    act(() => {
      result.current.addColumnType("t1", "日時", "datetime-auto");
    });
    act(() => {
      result.current.renameColumn("t1", "日時", "測定日時");
    });
    expect(result.current.getSnapshot().t1.columns).toEqual({ 測定日時: ["datetime-auto"] });
  });

  it("移し先に既にふるまいがあれば配列を合わせて重複を除く", () => {
    const { result } = setup();
    act(() => {
      result.current.addColumnType("t1", "名前", "note-link");
      result.current.addColumnType("t1", "名前", "datetime-auto");
      result.current.addColumnType("t1", "日時", "datetime-auto");
    });
    act(() => {
      result.current.renameColumn("t1", "日時", "名前");
    });
    expect(result.current.getSnapshot().t1.columns).toEqual({
      名前: ["note-link", "datetime-auto"],
    });
  });

  it("移す元が無い・同じ名前なら何もしない", () => {
    const { result } = setup();
    act(() => {
      result.current.addColumnType("t1", "日時", "datetime-auto");
    });
    act(() => {
      result.current.renameColumn("t1", "無い列", "X");
      result.current.renameColumn("t1", "日時", "日時");
    });
    expect(result.current.getSnapshot().t1.columns).toEqual({ 日時: ["datetime-auto"] });
  });
});

describe("TableMetaStoreProvider / removeColumnTypeFrom（列の保護の付け外し）", () => {
  it("指定した列だけから外し、他の列の保護は残る", () => {
    const { result } = setup();
    act(() => {
      result.current.addColumnType("t1", "質量", "protected");
      result.current.addColumnType("t1", "収率", "protected");
    });
    act(() => {
      result.current.removeColumnTypeFrom("t1", "質量", "protected");
    });
    expect(result.current.getSnapshot().t1.columns).toEqual({ 収率: ["protected"] });
  });

  it("最後の 1 つを外すと注釈が空になって保存対象から消える", () => {
    const { result } = setup();
    act(() => {
      result.current.addColumnType("t1", "質量", "protected");
    });
    act(() => {
      result.current.removeColumnTypeFrom("t1", "質量", "protected");
    });
    expect(result.current.getSnapshot().t1).toBeUndefined();
  });
});

describe("TableMetaStoreProvider / setColumnChoices", () => {
  it("選択肢の列にし、改名で一覧も移り、やめると一覧だけ消える（ほかの属性は残る）", () => {
    const { result } = setup();
    act(() => {
      result.current.addColumnType("t", "区分", "protected");
      result.current.setColumnChoices("t", "区分", ["粉", " 粉", "酵母"]);
    });
    expect(result.current.getSnapshot().t).toEqual({
      columns: { 区分: ["protected", "select"] },
      choices: { 区分: ["粉", "酵母"] },
    });
    act(() => result.current.renameColumn("t", "区分", "種類"));
    expect(result.current.getSnapshot().t.choices).toEqual({ 種類: ["粉", "酵母"] });
    act(() => result.current.setColumnChoices("t", "種類", null));
    expect(result.current.getSnapshot().t).toEqual({ columns: { 種類: ["protected"] } });
  });
});
