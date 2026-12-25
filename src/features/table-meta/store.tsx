// テーブル注釈ストア
//
// 旧 log-table / index-table の 2 つのストアを 1 つに統合したもの。テーブルの
// ふるまいはすべてここから導出する（どの列に何のはたらきが付いているか）。
// 標準 table ブロック + 外部ストアという方式自体は従来どおりで、テーブル本体は
// Markdown 書き出しでそのまま残る。

import {
  createContext,
  useCallback,
  useContext,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { tableColumnsEqual, tableRowNamesEqual } from "./columns-equal";
import type { CalcSource } from "../../blocks/calc/chain";
import { normalizeChoices } from "./select-column";
import {
  type CalcChartSource,
  columnTypesOf,
  hasColumnType as metaHasColumnType,
  isTableMetaEmpty,
  withColumnType,
  withoutColumnType,
  type ColumnType,
  type TableColumnsIndex,
  type TableRowNamesIndex,
  type TableMeta,
  type TableSource,
} from "./types";
import { ownGet, ownSet } from "../../lib/own-table";

type TableMetaState = Map<string, TableMeta>;

type TableMetaStoreValue = {
  /** テーブルブロック ID → 注釈 */
  metas: TableMetaState;
  // ── 列のふるまい ──
  /** そのふるまいを持つ列があるか */
  hasColumnType: (blockId: string, type: ColumnType) => boolean;
  /** 列にふるまいを付ける（適用位置が先頭列固定の間は、先頭列の名前を渡す） */
  addColumnType: (blockId: string, columnName: string, type: ColumnType) => void;
  /** 列名の付け替え（見出しの改名への追従）。移し先に既にふるまいがあれば合わせる */
  renameColumn: (blockId: string, from: string, to: string) => void;
  /** そのふるまいをテーブルから外す。note-link は行の紐付けも一緒に消える */
  removeColumnType: (blockId: string, type: ColumnType) => void;
  /** 1 つの列からだけふるまいを外す（保護のように、同じ型を複数の列に付けられるもの用） */
  removeColumnTypeFrom: (blockId: string, columnName: string, type: ColumnType) => void;
  /** 列を選択肢の列にして一覧を置く。null なら選択肢の列をやめる（一覧も消える） */
  setColumnChoices: (blockId: string, columnName: string, choices: string[] | null) => void;
  /** そのふるまいを持つテーブルの blockId 一覧 */
  blockIdsWithColumnType: (type: ColumnType) => string[];
  // ── キャプション（テーブルの名前） ──
  getCaption: (blockId: string) => string;
  setCaption: (blockId: string, caption: string) => void;
  // ── 取り込み元（外部データから作られた表の出所） ──
  getSource: (blockId: string) => TableSource | undefined;
  setSource: (blockId: string, source: TableSource | undefined) => void;
  // ── note-link 列の行 → ノート紐付け ──
  getNoteLinks: (blockId: string) => Record<string, string>;
  setNoteLink: (blockId: string, rowValue: string, noteId: string) => void;
  /** 1 表分の注釈を丸ごと差し替える（@メンションの改名で noteLinks・入力元を付け替えるとき） */
  replaceMeta: (blockId: string, meta: TableMeta) => void;
  /**
   * 工程グラフの線の名前を書く（TableMeta.edgeLabels）。consumerKey / producerKey は正規化済みの行名。
   * label が空なら消す
   */
  setEdgeLabel: (blockId: string, consumerKey: string, producerKey: string, label: string) => void;
  // ── 表の中身（計算ブロックなど「表を読む側」への配布）──
  /**
   * 表示名 → { 列名 → 列データ }。ホスト（ノート）が本文の変更のたびに置き直す。
   * ブロックの render に渡る editor.document は描画時点のスナップショットで
   * 古くなる（実測）ため、生きた表の中身はここから読む。null は未配布
   * （ノート読込直後など）。読む側は自前のフォールバックを持つ
   */
  tableColumns: TableColumnsIndex | null;
  /** ホストが本文の変更のたびに表の中身を置き直す */
  setTableColumns: (columns: TableColumnsIndex) => void;
  /** 表示名 → 行の名前（1 列目のテキスト）。cell("表", "行", "列") 用。null は未配布 */
  tableRowNames: TableRowNamesIndex | null;
  setTableRowNames: (rows: TableRowNamesIndex) => void;
  /** 表示名 → 表ブロック ID（書き戻し先の選択・保存は blockId で行う） */
  tableBlockIds: Record<string, string> | null;
  setTableBlockIds: (ids: Record<string, string>) => void;
  /**
   * そのうちデータ表（素材を参照する表）のブロック ID。calc の書き戻し先として選ぶと
   * セルに書く代わりに新しい列として見せるので、ピッカーが挙動を切り替えるために持つ
   */
  dataTableBlockIds: string[] | null;
  setDataTableBlockIds: (ids: string[]) => void;
  /** 変数を受け渡す計算ブロックの式（文書の順）。null は未配布 */
  calcSources: CalcSource[] | null;
  setCalcSources: (sources: CalcSource[]) => void;
  /**
   * calc ブロックからの書き戻し宣言（calcBlockId → 書きたい内容）。
   * 実際の書き込みはホストが行う（applyCalcWritebacks）。null で宣言を消す
   */
  calcWritebacks: Record<string, unknown[]>;
  setCalcWriteback: (calcBlockId: string, requests: unknown[] | null) => void;
  // ── 計算の結果をチャートの元データにする（calc が公開し、chart が読む） ──
  calcCharts: Record<string, CalcChartSource>;
  setCalcChart: (calcBlockId: string, source: CalcChartSource | null) => void;
  // ── 保存・復元 ──
  getSnapshot: () => Record<string, TableMeta>;
  restore: (data: Record<string, TableMeta> | undefined) => void;
  // ── ⠿ メニューからキャプション層の編集を始めるための受け渡し ──
  captionEditRequest: string | null;
  requestCaptionEdit: (blockId: string) => void;
  clearCaptionEditRequest: () => void;
};

const TableMetaContext = createContext<TableMetaStoreValue | null>(null);

export function TableMetaStoreProvider({ children }: { children: ReactNode }) {
  const [metas, setMetas] = useState<TableMetaState>(new Map());
  // 表の中身（表示名 → 列名 → 数値）。ホストが編集のたびに置き直す
  const [tableColumns, setTableColumnsState] = useState<TableColumnsIndex | null>(null);
  const setTableColumns = useCallback(
    (columns: TableColumnsIndex) => {
      // 中身が同じなら参照も変えない（calc の再評価を無駄に起こさない）。
      // 丸ごと JSON 化せず、同じ参照の大きな列は参照比較で済ませる
      setTableColumnsState((prev) => (prev && tableColumnsEqual(prev, columns) ? prev : columns));
    },
    []
  );
  const [tableRowNames, setTableRowNamesState] = useState<TableRowNamesIndex | null>(null);
  const setTableRowNames = useCallback((rows: TableRowNamesIndex) => {
    // 列と同じく、同じ参照の大きな並びは参照比較で済ませる
    setTableRowNamesState((prev) => (prev && tableRowNamesEqual(prev, rows) ? prev : rows));
  }, []);
  const [tableBlockIds, setTableBlockIdsState] = useState<Record<string, string> | null>(null);
  const setTableBlockIds = useCallback((ids: Record<string, string>) => {
    setTableBlockIdsState((prev) =>
      prev && JSON.stringify(prev) === JSON.stringify(ids) ? prev : ids
    );
  }, []);
  const [dataTableBlockIds, setDataTableBlockIdsState] = useState<string[] | null>(null);
  const setDataTableBlockIds = useCallback((ids: string[]) => {
    setDataTableBlockIdsState((prev) =>
      prev && JSON.stringify(prev) === JSON.stringify(ids) ? prev : ids
    );
  }, []);
  const [calcSources, setCalcSourcesState] = useState<CalcSource[] | null>(null);
  const setCalcSources = useCallback((sources: CalcSource[]) => {
    setCalcSourcesState((prev) =>
      prev && JSON.stringify(prev) === JSON.stringify(sources) ? prev : sources
    );
  }, []);
  // calc → 表の書き戻し宣言。書き込みハンドラ（ホスト）とは参照同値スキップで縁を切る
  const [calcWritebacks, setCalcWritebacksState] = useState<Record<string, unknown[]>>({});
  const setCalcWriteback = useCallback((calcBlockId: string, requests: unknown[] | null) => {
    setCalcWritebacksState((prev) => {
      const current = prev[calcBlockId];
      if (requests === null) {
        if (current === undefined) return prev;
        const next = { ...prev };
        delete next[calcBlockId];
        return next;
      }
      if (current && JSON.stringify(current) === JSON.stringify(requests)) return prev;
      return { ...prev, [calcBlockId]: requests };
    });
  }, []);
  const [calcCharts, setCalcChartsState] = useState<Record<string, CalcChartSource>>({});
  const setCalcChart = useCallback((calcBlockId: string, source: CalcChartSource | null) => {
    setCalcChartsState((prev) => {
      if (source) return prev[calcBlockId]?.signature === source.signature ? prev : { ...prev, [calcBlockId]: source };
      if (!prev[calcBlockId]) return prev;
      const { [calcBlockId]: _gone, ...rest } = prev;
      return rest;
    });
  }, []);
  const metasRef = useRef(metas);
  metasRef.current = metas;
  const [captionEditRequest, setCaptionEditRequest] = useState<string | null>(null);

  /** 1 テーブル分を書き換える。中身が空になったらエントリごと落とす */
  const updateMeta = useCallback(
    (blockId: string, mutate: (current: TableMeta) => TableMeta) => {
      setMetas((prev) => {
        const next = new Map(prev);
        const updated = mutate(prev.get(blockId) ?? {});
        if (isTableMetaEmpty(updated)) {
          if (!prev.has(blockId)) return prev;
          next.delete(blockId);
        } else {
          next.set(blockId, updated);
        }
        return next;
      });
    },
    []
  );

  const hasColumnType = useCallback(
    (blockId: string, type: ColumnType) =>
      metaHasColumnType(metasRef.current.get(blockId), type),
    []
  );

  const addColumnType = useCallback(
    (blockId: string, columnName: string, type: ColumnType) => {
      updateMeta(blockId, (current) => ({
        ...current,
        columns: withColumnType(current.columns, columnName, type),
      }));
    },
    [updateMeta]
  );

  const renameColumn = useCallback(
    (blockId: string, from: string, to: string) => {
      if (from === to) return;
      updateMeta(blockId, (current) => {
        const moving = columnTypesOf(current.columns, from);
        // 移すものが無ければ何もしない（改名追従は同じ変化で複数回呼ばれうる）
        if (!current.columns || moving.length === 0) return current;
        const columns: Record<string, ColumnType[]> = {};
        for (const [name, types] of Object.entries(current.columns)) {
          if (name !== from) ownSet(columns, name, types);
        }
        ownSet(columns, to, Array.from(new Set([...columnTypesOf(columns, to), ...moving])));
        const next: TableMeta = { ...current, columns };
        // 選択肢の一覧も列名で持っているので、いっしょに移す（列名は外から来るので、自前のキーだけを見る）
        const list = ownGet(current.choices, from);
        if (list) {
          const choices: Record<string, string[]> = {};
          for (const [name, items] of Object.entries(current.choices ?? {})) {
            if (name !== from) ownSet(choices, name, items);
          }
          ownSet(choices, to, list);
          next.choices = choices;
        }
        return next;
      });
    },
    [updateMeta]
  );

  const removeColumnType = useCallback(
    (blockId: string, type: ColumnType) => {
      updateMeta(blockId, (current) => {
        const columns = withoutColumnType(current.columns, type);
        const next: TableMeta = { ...current, columns };
        // 行とノートの紐付けは note-link 列のデータなので、外すときに一緒に消す
        // （ノート本体は残る）
        if (type === "note-link") delete next.noteLinks;
        if (Object.keys(columns).length === 0) delete next.columns;
        return next;
      });
    },
    [updateMeta]
  );

  const removeColumnTypeFrom = useCallback(
    (blockId: string, columnName: string, type: ColumnType) => {
      updateMeta(blockId, (current) => {
        const types = columnTypesOf(current.columns, columnName);
        if (!current.columns || !types.includes(type)) return current;
        const columns: Record<string, ColumnType[]> = { ...current.columns };
        const kept = types.filter((t) => t !== type);
        if (kept.length > 0) ownSet(columns, columnName, kept);
        else delete columns[columnName];
        const next: TableMeta = { ...current, columns };
        if (Object.keys(columns).length === 0) delete next.columns;
        return next;
      });
    },
    [updateMeta]
  );

  const setColumnChoices = useCallback(
    (blockId: string, columnName: string, choices: string[] | null) => {
      // 列名がそのままキーになる。"constructor" や "__proto__" でも使えるように、自前のキーだけを引く
      if (columnName === "") return;
      updateMeta(blockId, (current) => {
        const { [columnName]: _old, ...restChoices } = current.choices ?? {};
        const next: TableMeta = { ...current };
        if (choices) {
          next.columns = withColumnType(current.columns, columnName, "select");
          next.choices = { ...restChoices, [columnName]: normalizeChoices(choices) };
          return next;
        }
        const { [columnName]: _types, ...restColumns } = current.columns ?? {};
        const kept = columnTypesOf(current.columns, columnName).filter((type) => type !== "select");
        next.columns = kept.length > 0 ? { ...current.columns, [columnName]: kept } : restColumns;
        next.choices = restChoices;
        if (Object.keys(next.columns).length === 0) delete next.columns;
        if (Object.keys(restChoices).length === 0) delete next.choices;
        return next;
      });
    },
    [updateMeta]
  );

  const blockIdsWithColumnType = useCallback((type: ColumnType) => {
    const ids: string[] = [];
    metasRef.current.forEach((meta, blockId) => {
      if (metaHasColumnType(meta, type)) ids.push(blockId);
    });
    return ids;
  }, []);

  const getCaption = useCallback(
    (blockId: string) => metasRef.current.get(blockId)?.caption ?? "",
    []
  );

  const setCaption = useCallback(
    (blockId: string, caption: string) => {
      const trimmed = caption.trim();
      updateMeta(blockId, (current) => {
        const next: TableMeta = { ...current };
        if (trimmed.length > 0) next.caption = trimmed;
        else delete next.caption;
        return next;
      });
    },
    [updateMeta]
  );

  const getSource = useCallback(
    (blockId: string) => metasRef.current.get(blockId)?.source,
    []
  );

  const setSource = useCallback(
    (blockId: string, source: TableSource | undefined) => {
      updateMeta(blockId, (current) => {
        const next: TableMeta = { ...current };
        if (source) next.source = source;
        else delete next.source;
        return next;
      });
    },
    [updateMeta]
  );

  const getNoteLinks = useCallback(
    (blockId: string) => metasRef.current.get(blockId)?.noteLinks ?? {},
    []
  );

  const setNoteLink = useCallback(
    (blockId: string, rowValue: string, noteId: string) => {
      updateMeta(blockId, (current) => ({
        ...current,
        noteLinks: { ...current.noteLinks, [rowValue]: noteId },
      }));
    },
    [updateMeta]
  );

  const replaceMeta = useCallback(
    (blockId: string, meta: TableMeta) => {
      updateMeta(blockId, () => meta);
    },
    [updateMeta]
  );

  const setEdgeLabel = useCallback(
    (blockId: string, consumerKey: string, producerKey: string, label: string) => {
      const trimmed = label.trim();
      // 行名がそのままキーになる。"__proto__" は素のオブジェクトに書けない（黙って消える）ので受け付けない
      if (consumerKey === "__proto__" || producerKey === "__proto__") return;
      updateMeta(blockId, (current) => {
        const labels = { ...current.edgeLabels };
        const forConsumer = { ...ownGet(labels, consumerKey)! };
        if (trimmed.length > 0) ownSet(forConsumer, producerKey, trimmed);
        else delete forConsumer[producerKey];
        if (Object.keys(forConsumer).length > 0) ownSet(labels, consumerKey, forConsumer);
        else delete labels[consumerKey];
        const next: TableMeta = { ...current, edgeLabels: labels };
        if (Object.keys(labels).length === 0) delete next.edgeLabels;
        return next;
      });
    },
    [updateMeta]
  );

  const getSnapshot = useCallback((): Record<string, TableMeta> => {
    const result: Record<string, TableMeta> = {};
    metasRef.current.forEach((meta, blockId) => {
      if (!isTableMetaEmpty(meta)) result[blockId] = meta;
    });
    return result;
  }, []);

  const restore = useCallback((data: Record<string, TableMeta> | undefined) => {
    const next = new Map<string, TableMeta>();
    for (const [blockId, meta] of Object.entries(data ?? {})) {
      if (!isTableMetaEmpty(meta)) next.set(blockId, meta);
    }
    setMetas(next);
    // ノートをまたいで前のノートの配布・宣言を残さない（誤書き込み防止）
    setTableColumnsState(null);
    setTableRowNamesState(null);
    setTableBlockIdsState(null);
    setDataTableBlockIdsState(null);
    setCalcSourcesState(null);
    setCalcWritebacksState({});
  }, []);

  const requestCaptionEdit = useCallback((blockId: string) => {
    setCaptionEditRequest(blockId);
  }, []);

  const clearCaptionEditRequest = useCallback(() => {
    setCaptionEditRequest(null);
  }, []);

  return (
    <TableMetaContext.Provider
      value={{
        metas,
        hasColumnType,
        addColumnType,
        renameColumn,
        removeColumnType,
        removeColumnTypeFrom,
        setColumnChoices,
        blockIdsWithColumnType,
        getCaption,
        setCaption,
        getSource,
        setSource,
        getNoteLinks,
        setNoteLink,
        replaceMeta,
        setEdgeLabel,
        tableColumns,
        setTableColumns,
        tableRowNames,
        setTableRowNames,
        tableBlockIds,
        setTableBlockIds,
        dataTableBlockIds,
        setDataTableBlockIds,
        calcSources,
        setCalcSources,
        calcWritebacks,
        setCalcWriteback,
        calcCharts,
        setCalcChart,
        getSnapshot,
        restore,
        captionEditRequest,
        requestCaptionEdit,
        clearCaptionEditRequest,
      }}
    >
      {children}
    </TableMetaContext.Provider>
  );
}

export function useTableMetaStore(): TableMetaStoreValue {
  const ctx = useContext(TableMetaContext);
  if (!ctx) {
    throw new Error("useTableMetaStore must be used within TableMetaStoreProvider");
  }
  return ctx;
}

/**
 * Provider が無い場所（Storybook の単体ストーリーや将来の mount 形態）でも
 * 落ちずに使うための optional 版。チャートブロックの「参照テーブル名の解決」や
 * ドラッグハンドルメニューのように、無ければ無いで動ける読み書きに使う。
 */
export function useTableMetaStoreOptional(): TableMetaStoreValue | null {
  return useContext(TableMetaContext);
}

export type { TableMetaStoreValue };
