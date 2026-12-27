// @vitest-environment jsdom
// 列名がオブジェクトの元から持つ名前でも、表の注釈の操作と保存・読み直しができることの試験。
// 列の値が配列でない注釈（外から来たもの）で落ちないことも見る

import { describe, expect, it } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { repairDocumentShape } from "../../lib/document-shape";
import { columnBehaviorMenuState } from "./column-behavior";
import { protectedColumnNames, resolveTableProtection } from "./column-protection";
import { columnChoices, selectColumnNames } from "./select-column";
import { TableMetaStoreProvider, useTableMetaStore } from "./store";
import { findColumnNameByType, hasColumnType, withColumnType, withoutColumnType, type TableMeta } from "./types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const setup = () =>
  renderHook(() => useTableMetaStore(), {
    wrapper: ({ children }) => <TableMetaStoreProvider>{children}</TableMetaStoreProvider>,
  });

const globalNames = () => [
  Object.getOwnPropertyNames(Object.prototype).sort().join(),
  Object.getOwnPropertyNames(Object).sort().join(),
  Object.getOwnPropertyNames(Function.prototype).sort().join(),
];

describe("原型の名前の列名", () => {
  for (const name of ["constructor", "toString", "hasOwnProperty", "__proto__"]) {
    it(`${name}: 種類の設定・名前の変更・選択肢・保存と読み直し`, () => {
      const before = globalNames();
      const { result } = setup();
      const run = (op: () => void) => act(op);
      const meta = () => result.current.getSnapshot().t;
      const to = `${name === "toString" ? "valueOf" : "toString"}`;

      run(() => result.current.addColumnType("t", name, "protected"));
      expect([...protectedColumnNames(meta())]).toEqual([name]);
      run(() => result.current.removeColumnTypeFrom("t", name, "protected"));
      expect(meta()).toBeUndefined();

      run(() => result.current.setColumnChoices("t", name, ["a", "b"]));
      expect(columnChoices(meta(), name)).toEqual(["a", "b"]);
      run(() => result.current.setColumnChoices("t", name, ["b", "a"]));
      expect(columnChoices(meta(), name)).toEqual(["b", "a"]);

      run(() => result.current.renameColumn("t", name, to));
      expect(columnChoices(meta(), to)).toEqual(["b", "a"]);
      expect(columnChoices(meta(), name)).toBeNull();
      run(() => result.current.renameColumn("t", to, name));

      const saved = JSON.stringify({ pages: [{ id: "main", title: "", blocks: [], tableMeta: result.current.getSnapshot() }] });
      const loaded = repairDocumentShape(JSON.parse(saved)) as { pages: { tableMeta: Record<string, TableMeta> }[] };
      run(() => result.current.restore(loaded.pages[0]!.tableMeta));
      expect(selectColumnNames(meta())).toEqual([name]);
      expect(columnChoices(meta(), name)).toEqual(["b", "a"]);
      expect(columnBehaviorMenuState([name], meta(), 0).select).toBe("disable");

      run(() => result.current.setColumnChoices("t", name, null));
      expect(meta()).toBeUndefined();
      expect(globalNames()).toEqual(before);
    });
  }

  it("列の値が配列でない注釈でも落ちず、ふるまいの無い列として扱う", () => {
    const meta = { columns: { a: 5, b: null, c: "protected", d: { includes: 1 }, e: ["protected"] } } as unknown as TableMeta;
    expect(hasColumnType(meta, "select")).toBe(false);
    expect(findColumnNameByType(meta, "protected")).toBe("e");
    expect([...protectedColumnNames(meta)]).toEqual(["e"]);
    expect(resolveTableProtection(meta, {}, "t").autoColumns!.size).toBe(0);
    expect(selectColumnNames(meta)).toEqual([]);
    expect(columnChoices(meta, "a")).toBeNull();
    expect(columnBehaviorMenuState(["a"], meta, 0).protect).toBe("enable");
    expect(withColumnType(meta.columns, "a", "select").a).toEqual(["select"]);
    expect(Object.keys(withoutColumnType(meta.columns, "select"))).toEqual(["e"]);

    const { result } = setup();
    act(() => result.current.restore({ t: meta }));
    act(() => result.current.renameColumn("t", "a", "e"));
    act(() => result.current.removeColumnTypeFrom("t", "b", "protected"));
    act(() => result.current.setColumnChoices("t", "c", ["x"]));
    expect(columnChoices(result.current.getSnapshot().t, "c")).toEqual(["x"]);
  });
});
