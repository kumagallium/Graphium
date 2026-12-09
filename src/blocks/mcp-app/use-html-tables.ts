// 自作の HTML のブロックに渡す表を、同じノートから読む（フック）
//
// 選んだ表（props.htmlTables の id）だけを読む。ノートの文書が変わったら、間を置いて読み直し、
// 渡す中身が変わったときだけ新しい値にする（変わらないうちは同じ配列のまま。枠への再送を増やさない）。
// ノートから消えた表は黙って渡さず、missing に数える。

import { useEffect, useMemo, useRef, useState } from "react";
import { t } from "../../i18n";
import { useLinkStore } from "../../features/block-link/store";
import {
  buildGraphiumTables,
  parseHtmlTables,
  type GraphiumTable,
  type HtmlTablesBinding,
  type TableSource,
} from "../../features/custom-blocks/html-tables";
import { collectNoteTables, type NoteTable } from "./table-columns";
import type { TableChipItem, TableOption } from "./html-tables-ui";

/** 文書の変化から、読み直すまでの間（打鍵のたびに読まない） */
export const HTML_TABLES_REFRESH_MS = 600;

/** 一覧・ラベルに出す表の名前（表は「表 {n}」、データ表は見出し） */
export function noteTableName(table: NoteTable): string {
  return table.kind === "table" ? t("mcpApp.setup.tableN", { n: String(table.ordinal) }) : table.label;
}

/** 開いているノートの id（ノートの外の画面・テンプレートの閲覧・共有ビューなど、取れないときは null＝表は渡せない） */
export function useOptionalNoteId(): string | null {
  try {
    return useLinkStore().noteId ?? null;
  } catch {
    return null;
  }
}

/** 選んだ表をノートから読み、渡す形にする（選んだ表だけ読む。データ表で素材がまだ読めていないものは読み込む） */
export async function readSelectedTables(
  doc: any[] | null | undefined,
  ids: string[],
): Promise<{ tables: GraphiumTable[]; missing: number; items: TableChipItem[] }> {
  const found = collectNoteTables(doc, new Set(ids));
  const sources: TableSource[] = await Promise.all(
    ids.map(async (id) => {
      const nt = found.find((x) => x.id === id);
      if (!nt) return { id, name: "", data: null };
      let data = nt.data;
      if (!data && nt.load) {
        try {
          data = await nt.load();
        } catch {
          data = null;
        }
      }
      return { id, name: noteTableName(nt), data };
    }),
  );
  return {
    ...buildGraphiumTables(ids, sources),
    // チップの列に出す（ノートから消えた・読めなかった表は found: false）
    items: sources.map((s) => ({ id: s.id, name: s.name, found: !!s.data })),
  };
}

/** 小窓の一覧に出す、このノートの表（名前・列数・行数。データ表で素材がまだ読めていないものは大きさなし） */
export function tableOptionsOf(doc: any[] | null | undefined): TableOption[] {
  return collectNoteTables(doc).map((nt) => ({
    id: nt.id,
    name: noteTableName(nt),
    ...(nt.data ? { size: { columns: nt.data.headers.length, rows: nt.data.rows.length } } : {}),
  }));
}

export type HtmlTablesState = {
  /** 選んだ表の id */
  ids: string[];
  /** 渡す表。選んでいない・まだ読めていないときは undefined */
  tables: GraphiumTable[] | undefined;
  /** 見つからなかった表の数 */
  missing: number;
  /** チップの列に出す表（選んだ順。まだ読めていないときは空） */
  items: TableChipItem[];
};

/**
 * enabled が false（他人のノート・エディタが無い）のときは、選んでいても何も渡さず、読みもしない。
 * ids は選んだ表。tables は、文書が変わって中身が変わったときだけ新しい配列になる
 */
export function useHtmlTables(rawProp: unknown, editor: any, enabled: boolean, binding: HtmlTablesBinding): HtmlTablesState {
  // 選びは、このノート × 読み込んだこの HTML のものだけ有効（合わなければ「選んでいない」）
  const ids = useMemo(
    () => parseHtmlTables(rawProp, binding),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [rawProp, binding.noteId, binding.sha],
  );
  // 読み直しの連番（遅れて終わった古い読み取りを採らない）
  const seq = useRef(0);
  // key は読み取り時の選び（ids）。選びが替わった直後に、前の選びの表を渡さないために持つ
  const [read, setRead] = useState<{ key: string; tables: GraphiumTable[]; missing: number; items: TableChipItem[] } | null>(null);
  const idsKey = ids.join("\u0000");

  useEffect(() => {
    if (!enabled || !editor || ids.length === 0) {
      setRead(null);
      return;
    }
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let lastKey = "";
    const run = async () => {
      const mine = ++seq.current;
      let next: { tables: GraphiumTable[]; missing: number; items: TableChipItem[] };
      try {
        next = await readSelectedTables(editor.document, ids);
      } catch {
        // 読めなかったときは、渡さない側に倒す
        if (!cancelled && mine === seq.current) {
          lastKey = "";
          setRead(null);
        }
        return;
      }
      if (cancelled || mine !== seq.current) return;
      // 中身が同じなら、前の値のままにする
      const key = JSON.stringify(next);
      if (key === lastKey) return;
      lastKey = key;
      setRead({ ...next, key: idsKey });
    };
    void run();
    const unsubscribe = editor.onChange?.(() => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => void run(), HTML_TABLES_REFRESH_MS);
    });
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
      if (typeof unsubscribe === "function") unsubscribe();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, editor, ids, idsKey]);

  const active = enabled && ids.length > 0;
  const fresh = active && read?.key === idsKey ? read : null;
  return { ids: active ? ids : [], tables: fresh?.tables, missing: fresh?.missing ?? 0, items: fresh?.items ?? [] };
}
