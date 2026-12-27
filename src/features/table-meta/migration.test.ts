import { describe, expect, it } from "vitest";
import { migrateTableMeta } from "./migration";

/** ヘッダ 2 列 + 空のデータ行 1 つを持つテーブルブロック（旧 inline 配列形式のセル） */
function tableBlock(id: string, firstHeader: string) {
  const cell = (text: string) => [{ type: "text", text, styles: {} }];
  return {
    id,
    type: "table",
    content: {
      type: "tableContent",
      rows: [
        { cells: [cell(firstHeader), cell("値")] },
        { cells: [cell(""), cell("")] },
      ],
    },
  };
}

/** 新しい tableCell 形式のセルを持つテーブルブロック */
function tableCellBlock(id: string, firstHeader: string) {
  const cell = (text: string) => ({
    type: "tableCell",
    content: [{ type: "text", text, styles: {} }],
    props: {},
  });
  return {
    id,
    type: "table",
    content: {
      type: "tableContent",
      rows: [{ cells: [cell(firstHeader), cell("値")] }],
    },
  };
}

describe("migrateTableMeta", () => {
  it("記録テーブルを先頭列の datetime-auto に変換し、名前をキャプションへ移す", () => {
    const result = migrateTableMeta({
      blocks: [tableBlock("t1", "日時")],
      logTables: { t1: { name: "血圧の記録" } },
    });
    expect(result).toEqual({
      t1: { columns: { 日時: ["datetime-auto"] }, caption: "血圧の記録" },
    });
  });

  it("名前が無い記録テーブルはキャプションを持たない", () => {
    const result = migrateTableMeta({
      blocks: [tableBlock("t1", "日時")],
      logTables: { t1: {} },
    });
    expect(result).toEqual({ t1: { columns: { 日時: ["datetime-auto"] } } });
  });

  it("インデックステーブルを先頭列の note-link と noteLinks に変換する", () => {
    const result = migrateTableMeta({
      blocks: [tableBlock("t1", "名前")],
      indexTables: { t1: { 試料A: "note-1", 試料B: "note-2" } },
    });
    expect(result).toEqual({
      t1: {
        columns: { 名前: ["note-link"] },
        noteLinks: { 試料A: "note-1", 試料B: "note-2" },
      },
    });
  });

  it("紐付けが空のインデックステーブルは noteLinks を持たない", () => {
    const result = migrateTableMeta({
      blocks: [tableBlock("t1", "名前")],
      indexTables: { t1: {} },
    });
    expect(result).toEqual({ t1: { columns: { 名前: ["note-link"] } } });
  });

  it("両方が付いたテーブルは同じ列に 2 つのふるまいが並ぶ", () => {
    const result = migrateTableMeta({
      blocks: [tableBlock("t1", "日時")],
      logTables: { t1: {} },
      indexTables: { t1: { "2026-08-13 10:00": "note-1" } },
    });
    expect(result).toEqual({
      t1: {
        columns: { 日時: ["datetime-auto", "note-link"] },
        noteLinks: { "2026-08-13 10:00": "note-1" },
      },
    });
  });

  it("tableMeta があれば旧フィールドは無視する（新形式が唯一の真実）", () => {
    const result = migrateTableMeta({
      blocks: [tableBlock("t1", "日時")],
      tableMeta: { t1: { caption: "新形式" } },
      logTables: { t2: { name: "旧形式" } },
    });
    expect(result).toEqual({ t1: { caption: "新形式" } });
  });

  it("旧フィールドが無ければ undefined を返す", () => {
    expect(migrateTableMeta({ blocks: [tableBlock("t1", "日時")] })).toBeUndefined();
    expect(migrateTableMeta({ blocks: [], logTables: {}, indexTables: {} })).toBeUndefined();
    expect(migrateTableMeta(undefined)).toBeUndefined();
  });

  it("入れ子のブロックにあるテーブルからも列名を拾う", () => {
    const result = migrateTableMeta({
      blocks: [
        { id: "step1", type: "step", children: [tableBlock("t1", "測定日")] },
      ],
      logTables: { t1: {} },
    });
    expect(result).toEqual({ t1: { columns: { 測定日: ["datetime-auto"] } } });
  });

  it("tableCell 形式のセルからも列名を拾う", () => {
    const result = migrateTableMeta({
      blocks: [tableCellBlock("t1", "観察日")],
      logTables: { t1: {} },
    });
    expect(result).toEqual({ t1: { columns: { 観察日: ["datetime-auto"] } } });
  });

  it("ヘッダが空・ブロックが見つからない場合は空文字キーになる（先頭列固定なので実害は無い）", () => {
    expect(
      migrateTableMeta({ blocks: [tableBlock("t1", "")], logTables: { t1: {} } })
    ).toEqual({ t1: { columns: { "": ["datetime-auto"] } } });
    expect(migrateTableMeta({ blocks: [], logTables: { missing: {} } })).toEqual({
      missing: { columns: { "": ["datetime-auto"] } },
    });
  });

  // ノートの JSON は "__proto__" を自前のキーとして持てる。表をそのキーで引くと Object.prototype が返るので、
  // そこへ列・キャプション・リンクを書くと、アプリ全体のオブジェクトに生える
  describe("Object.prototype の名前のキー", () => {
    const PROTO_NAMES = ["__proto__", "constructor", "toString", "valueOf", "hasOwnProperty"];
    const probe = (): Record<string, unknown> => ({});
    const inherited = () => {
      const names: string[] = [];
      for (const name in probe()) names.push(name);
      return names;
    };

    it("古い形のキーに原型の名前があっても、ほかのオブジェクトに何も生えない", () => {
      for (const name of PROTO_NAMES) {
        const page = JSON.parse(
          JSON.stringify({ blocks: [tableBlock("t1", "観察日")] }).slice(0, -1) +
            `,"logTables":{"${name}":{"name":"X"},"t1":{"name":"記録"}},"indexTables":{"${name}":{"row":"note"},"t1":{"row":"n1"}}}`,
        );
        const result = migrateTableMeta(page);
        expect(result).toEqual({
          t1: { columns: { 観察日: ["datetime-auto", "note-link"] }, caption: "記録", noteLinks: { row: "n1" } },
        });
        expect(Object.keys(result ?? {})).toEqual(["t1"]);
      }
      expect(probe().columns).toBeUndefined();
      expect(probe().caption).toBeUndefined();
      expect(probe().noteLinks).toBeUndefined();
      expect(inherited()).toEqual([]);
    });

    it("原型の名前のキーだけの古い形は、表が 1 つも無い扱いになる", () => {
      const page = JSON.parse('{"blocks":[],"logTables":{"__proto__":{"name":"X"}}}');
      expect(migrateTableMeta(page)).toBeUndefined();
      expect(inherited()).toEqual([]);
    });

    it("新しい形（tableMeta）からも原型の名前のキーを除く。無ければ同じ表を返す", () => {
      const clean = { t1: { caption: "記録" } };
      expect(migrateTableMeta({ tableMeta: clean })).toBe(clean);

      const page = JSON.parse('{"tableMeta":{"t1":{"caption":"記録"},"__proto__":{"caption":"X"},"constructor":{"caption":"Y"}}}');
      const result = migrateTableMeta(page);
      expect(Object.keys(result ?? {})).toEqual(["t1"]);
      expect(Object.getPrototypeOf(result)).toBe(Object.prototype);
      expect(probe().caption).toBeUndefined();
    });
  });
});
