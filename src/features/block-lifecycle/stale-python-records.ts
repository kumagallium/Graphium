// Python ブロックが結果に残した、表についての控えのうち、いまの表に当たらなくなったものを落とす
// （手元の外へ出す写し用）。どちらの控えも、画面には出ない。
//
// - 書き込みの控え: 実行したときの値を、行の順のまま持つ。表・列・行を消しても残る。値だけを抜かず、控えごと
//   落とす（控えの無い列へは、次に実行したときに書いてよいかを聞き直す）。いまの表に当たる控えは、表に出ている
//   値と同じなので残す
// - 読んだ表の控え: 表と列の名前を持つ。消した名前・変える前の名前だけを外す。外しても、「表が変わっています」の
//   出方は変わらない（名前の消えた表とは、中身のハッシュがもう合わない。結果を書いた列は、ハッシュに入っていない）

import { collectTableTexts, type TableText } from "../../blocks/calc/table-scope";
import { pythonRowsCurrent, tableWriteAsColumnWrites } from "../../blocks/python/tables";
import { SUPPORTED_LOCALES } from "../../i18n";
import type { TableMeta } from "../../lib/document-types";
import { parsePythonOutput, stringifyPythonOutput, type PythonOutputInputs, type PythonOutputWrite } from "../python-block/python";
import { tableDisplayNamesOf } from "../table-meta/auto-name";
import { mapBlockProps, type LiveBlocks } from "./live-blocks";

/** 控えと見比べるための、いまの表 */
type Tables = {
  /** その書き込みの控えが、いまの表に当たるか */
  fits: (write: PythonOutputWrite) => boolean;
  /** 読んだ表の控えのうち、いまの表と列の名前の分。外すものが無ければ同じ参照 */
  namesIn: (inputs: PythonOutputInputs) => PythonOutputInputs;
};

function readTables(blocks: any[], live: LiveBlocks, tableMeta: Readonly<Record<string, TableMeta>> | undefined): Tables {
  const texts = new Map<string, TableText | undefined>();
  const textOf = (blockId: string) => {
    if (!texts.has(blockId)) texts.set(blockId, collectTableTexts([live.get(blockId)], new Map([[blockId, blockId]]))[0]);
    return texts.get(blockId);
  };
  /** データ表の行と列は素材の側にある（ここでは読めないので、あるものとする） */
  const isData = (blockId: string) => live.get(blockId)?.type === "dataTable";
  const hasColumn = (blockId: string, column: string) =>
    isData(blockId) || !!textOf(blockId)?.headers.some((h) => h.trim() === column);

  // 名前の無い表の自動の名前（「表 1」）は、実行したときの画面の言語で控えてある
  const named = new Map<string, string[]>();
  for (const [id, name] of SUPPORTED_LOCALES.flatMap((locale) => [...tableDisplayNamesOf(blocks, tableMeta, locale)])) {
    named.set(name, [...(named.get(name) ?? []), id]);
  }

  return {
    fits: ({ tableBlockId: id, column, rows }) =>
      isData(id) || (live.get(id)?.type === "table" && hasColumn(id, column) && pythonRowsCurrent(textOf(id)!, column, rows) === rows),
    namesIn: (inputs) => {
      const tables = inputs.tables.filter((name) => named.has(name));
      const skip = inputs.skip.filter(([name, column]) => named.get(name)?.some((id) => hasColumn(id, column.trim())));
      return tables.length === inputs.tables.length && skip.length === inputs.skip.length ? inputs : { ...inputs, tables, skip };
    },
  };
}

/** 当たらない控えを落とした保存形。落とすものが無ければ null */
function outputWithin(raw: unknown, { fits, namesIn }: Tables): string | null {
  const output = parsePythonOutput(raw);
  // 読めない結果は画面に出ない。何が入っているか分からないので、まるごと落とす
  if (!output) return raw ? "" : null;
  const { inputs, writes = [], tableWrites = [], ...rest } = output;
  const keptInputs = inputs && namesIn(inputs);
  const keptWrites = writes.filter(fits);
  const keptTables = tableWrites.filter((write) => tableWriteAsColumnWrites(write).every(fits));
  if (keptInputs === inputs && keptWrites.length === writes.length && keptTables.length === tableWrites.length) return null;
  return stringifyPythonOutput({
    ...rest,
    ...(keptInputs ? { inputs: keptInputs } : {}),
    ...(keptWrites.length > 0 ? { writes: keptWrites } : {}),
    ...(keptTables.length > 0 ? { tableWrites: keptTables } : {}),
  });
}

/** 落とすものが無ければ同じ参照。blocks は書き換えない */
export function withoutStalePythonRecords<T>(
  blocks: T[],
  live: LiveBlocks,
  tableMeta: Readonly<Record<string, TableMeta>> | undefined,
): T[] {
  if (![...live.values()].some((block) => block?.type === "python")) return blocks;
  const tables = readTables(blocks, live, tableMeta);
  return mapBlockProps(blocks, ({ type, props }) => {
    const output = type === "python" ? outputWithin(props.output, tables) : null;
    return output === null ? props : { ...props, output };
  });
}
