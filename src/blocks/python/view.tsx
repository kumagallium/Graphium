// Python ブロック（コードを書き、押したときだけ隔離した枠で Pyodide で動かして出力を見る）
//
// 表示: コード入力欄（等幅の textarea）＋「実行」「止める」＋出力欄。結果が残っているブロックは、ふだんは結果と
// キャプションだけを出し、「コードを開く」でコードを出す（result-first.tsx）。開いただけでは動かさない
// （共有ノートを受け取っただけでも動かない）。出力は props.output（JSON・検証つき）に残す。実行が終わったとき（成功・例外とも）だけ。止める・時間切れ・枠に届かないときは残さない。
// 枠は隔離ページ /python-sandbox（features/python-block/）。初回は「Python を使えるようにする」で
// 実行環境（約 13 MB）を取る。出力は React のテキストと <img>（検証済みの base64 だけ）で描く。
// 配色は design.md のトークン（--color-*）のみを使う。

import { createReactBlockSpec } from "@blocknote/react";
import { pythonExportTexts } from "./to-markdown";
import { EXTERNAL_BLOCK_BREAK, ExternalCodeBlock } from "../external-code";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Library, Play, Sparkles, Square, Terminal, X } from "lucide-react";
import { subscribeEditorContentChange } from "../../lib/editor-content-change";
import { PythonRunFrame, type PythonFrameProblem } from "../../features/python-block/PythonRunFrame";
import { HighlightedCodeEditor, HighlightedCodeView } from "../../features/python-block/HighlightedCode";
import { isPythonBundled, usePythonRuntime } from "../../features/python-block/runtime-client";
import { markPythonRunning, takePythonCrash } from "../../features/python-block/run-marker";
import {
  PYTHON_EXAMPLE,
  PYTHON_MAX_CODE_CHARS,
  PYTHON_OUTPUT_MAX_JSON_CHARS,
  PYTHON_RUN_TIMEOUT_MS,
  pythonWritesFit,
  buildPythonOutput,
  isOutputStale,
  importedPackageLabels,
  parsePythonOutput,
  pythonOutputImageIds,
  pngFileOfBase64,
  pngSizeOfBase64,
  pythonCodeOf,
  sha256Hex,
  stringifyPythonOutput,
  type PythonOutput as SavedPythonOutput,
  type PythonOutputImage,
  type PythonOutputInputs,
  type PythonOutputTableWrite,
  type PythonOutputWrite,
  type PythonPhase,
  type PythonResult,
  type PythonTablesPayload,
} from "../../features/python-block/python";
import { useTableMetaStoreOptional } from "../../features/table-meta/store";
import { computeTableDisplayNames } from "../../features/table-meta/auto-name";
import { readCellText } from "../../features/table-meta/table-cells";
import { readCellDataText } from "../chart/chart-data";
import { withProtectionBypass } from "../../features/table-meta/column-protection";
import { collectTableTexts, type TableText } from "../calc/table-scope";
import {
  buildPythonTablesPayload,
  PYTHON_RESERVED_TABLE_NAMES,
  planPythonTableWrites,
  planPythonWrites,
  pythonInputsDigest,
  pythonOutputColumnWrites,
  pythonWriteChips,
  pythonRowsCurrent,
  pythonWriteKey,
  pythonWritebackRequests,
  usesTables,
  type PendingPythonTableWrite,
  type PendingPythonWrite,
  type PythonTableWriteProblem,
  type PythonWriteChip,
  type PythonWriteProblem,
} from "./tables";
import { reportAiDraftAdopt } from "../../features/document-provenance/ai-draft-adopt";
import { getMcpAppUploadCallback } from "../mcp-app/callbacks";
import { McpAppSnapshot } from "../mcp-app/view";
import { canShowAppPanels } from "../../features/mcp-apps/sandbox";
import { t, useLocaleSubscription } from "../../i18n";
import { isAgentConfigured } from "../../features/settings/store";
import { useOptionalAiAvailable } from "../../features/ai-assistant/store";
import { getPythonArchiveUnusedCallback, getPythonAskAiCallback, getPythonSaveFirstCallback, subscribePythonAskAi } from "./callbacks";
import { clearPythonDraft, usePythonDraft } from "./draft";
import { PythonDraftView } from "./draft-view";
import { AnchoredPortal } from "../../ui/anchored-portal";
import { pythonBlockFor } from "./keep";
import type { SavedPythonCode } from "./saved-code";
import { canFoldPythonCode, PythonCaption, usePythonCodeOpen } from "./result-first";
import { pythonCaptionOf } from "./caption";
import { SavedCodePanel } from "./saved-code-panel";
import { savedCodeStore, savePythonCode } from "./saved-code-store";

/** 実行の前の保存を待つ上限（ms） */
const SAVE_FIRST_LIMIT_MS = 5000;

type RunState =
  | { kind: "idle" }
  // code は「実行」を押した時点のコード（実行中に編集しても、枠も結果も影響を受けない）
  // tables は「実行」を押した時点の表の写し（コードが表を使わなければ null）
  | { kind: "running"; runId: number; phase: PythonPhase | null; code: string; tables: PythonTablesPayload | null }
  // 結果が来た直後。ノートに残す（図の素材の保存）までは、この結果をそのまま見せる。残せたら idle に戻り、残した結果を出す
  | { kind: "done"; runId: number; result: PythonResult; saveFailed: boolean }
  | { kind: "problem"; problem: PythonFrameProblem | "timeout" };

export const PythonBlock = createReactBlockSpec(
  {
    type: "python" as const,
    propSchema: {
      // 動かす Python のコード
      code: { default: "" },
      // 最後の実行結果（JSON 文字列。形・上限は features/python-block/python.ts の parsePythonOutput。図は素材の fileId で指す）
      output: { default: "" },
      // 結果の下に出すキャプション（なければ ""）
      caption: { default: "" },
    },
    content: "none" as const,
  },
  {
    // ほかのアプリへ貼る形（text/html・text/plain）。Markdown の書き出しと同じに、コードと残した実行結果の
    // テキストをコードとして出す（to-markdown.ts。図は出さない）。画面の部品（ボタン・入力欄）は出さない
    toExternalHTML: (props) => {
      const parts = pythonExportTexts(props.block.props);
      const caption = pythonCaptionOf(props.block.props as { caption?: unknown }).trim();
      return (
        <div>
          {EXTERNAL_BLOCK_BREAK}
          <ExternalCodeBlock language="python" text={parts?.code ?? ""} />
          {(parts?.outputs ?? []).map((text, i) => (
            <ExternalCodeBlock key={i} language="text" text={text} />
          ))}
          {caption && <p>{caption}</p>}
        </div>
      );
    },
    render: (props) => {
      // 言語切替でラベルを引き直す（BlockNote の render は Context を辿れないため購読する）
      useLocaleSubscription();
      const code = pythonCodeOf(props.block.props);
      const editable = (props.editor as any).isEditable !== false;
      const [draft, setDraft] = useState(code);
      const [run, setRun] = useState<RunState>({ kind: "idle" });
      const runIdRef = useRef(0);
      // 自分が書き込んだ最後の値。これと違う値が来たときだけ（取り込み・undo 等）下書きを差し替える
      const committedRef = useRef(code);
      const supported = canShowAppPanels("python");
      const runtime = usePythonRuntime(supported);
      // 「AI に頼む」の受け口（ノートを開いたあとに登録されるので、登録を待って描き直す）と、AI の下書き
      const askAi = useSyncExternalStore(
        subscribePythonAskAi,
        () => getPythonAskAiCallback(props.editor),
        () => undefined,
      );
      const aiDraft = usePythonDraft(props.editor, props.block.id);
      // AI の入口のゲート（到達性 + モデル登録）。「モデル無し」と分かったら描き直して「AI に頼む」を消す
      const aiAvailable = useOptionalAiAvailable(isAgentConfigured);
      // 実行中の runId（止める・時間切れ・新しい実行で 0 / 別の値になる。古い実行の結果を書かないための印）
      const activeRunRef = useRef(0);
      // 結果を受け取った（残す処理に入った）runId。同じ run の結果で 2 回は残さない
      const finishedRunRef = useRef(0);
      // 残した結果（他人のノートから来うるので、検証に通ったものだけ）
      const rawOutput = (props.block.props as { output?: unknown }).output;
      const savedOutput = useMemo(() => parsePythonOutput(rawOutput), [rawOutput]);
      // ふだんは結果だけを出し、コードは「コードを開く」で出す
      const canFold = canFoldPythonCode(code, savedOutput);
      const [codeOpen, setCodeOpen] = usePythonCodeOpen(props.editor, props.block.id, canFold);
      // 動かしている間・終わった直後・問題が出たとき・前回の実行で画面が落ちたとき・AI の下書きがあるときは、閉じる指定でも開いて見せる
      const [crashed, setCrashed] = useState(false);
      const closable = canFold && run.kind === "idle" && !crashed && !(editable && aiDraft);
      const folded = !codeOpen && closable;
      const caption = pythonCaptionOf(props.block.props as { caption?: unknown });
      const [captionEditing, setCaptionEditing] = useState(false);
      const shellRef = useRef<HTMLDivElement>(null);
      const openCodeRef = useRef<HTMLButtonElement>(null);
      // 開閉を押したあと: 押したボタンが消えるのでフォーカスを移し、伸び縮みしたブロックの頭を見える所に置く
      const toggledRef = useRef(false);
      useEffect(() => {
        if (!toggledRef.current) return;
        toggledRef.current = false;
        const shell = shellRef.current;
        const target = folded ? openCodeRef.current : (shell?.querySelector<HTMLElement>("textarea") ?? shell?.querySelector<HTMLElement>("[data-python-close]"));
        target?.focus({ preventScroll: true });
        // 頭が画面の上へ隠れたときだけ送る（見えているのに動かすと、読んでいた場所を失う）
        if (shell && shell.getBoundingClientRect().top < 0) shell.scrollIntoView({ block: "start" });
      }, [folded]);
      const toggleCode = (open: boolean) => {
        toggledRef.current = true;
        setSavedOpen(false);
        setCodeOpen(open);
      };
      // 今のコードのハッシュ（残した結果が古いかの判定に使う。数え終わるまでは判定しない）
      const [codeHash, setCodeHash] = useState<string | null>(null);
      useEffect(() => {
        if (!savedOutput) return;
        let cancelled = false;
        void sha256Hex(code).then((h) => {
          if (!cancelled) setCodeHash(h);
        });
        return () => {
          cancelled = true;
        };
      }, [code, savedOutput]);

      // ── 表とのやりとり ──
      const tableStore = useTableMetaStoreOptional();
      const tableStoreRef = useRef(tableStore);
      tableStoreRef.current = tableStore;
      // いまの文書の表をテキストのまま読む。押したとき・本文が変わったときに呼ぶ
      // （描画に渡る props.block は古くなるので、エディタから読み直す）
      const readTables = (): TableText[] => {
        const doc = (props.editor as any).document;
        if (!Array.isArray(doc)) return [];
        const store = tableStoreRef.current;
        const names = computeTableDisplayNames(doc, store ? store.getCaption : () => "");
        return collectTableTexts(doc, names, store?.calcWritebacks);
      };
      // 実行に渡した表の写し（結果が来たとき、読んだ表のハッシュと書き込み先の解決に使う）
      const runTablesRef = useRef<{ runId: number; texts: TableText[] } | null>(null);
      // 許しを待つ書き込みと、書けなかった宛先（最後の実行のぶん。ノートには残さない）
      const [pendingWrites, setPendingWrites] = useState<PendingPythonWrite[]>([]);
      // 読み込めなかったパッケージ（最後の実行のぶん。ノートには残さない）
      const [missingPackages, setMissingPackages] = useState<string[]>([]);
      // 表ごとの書き込みで許しを待つもの（最後の実行のぶん。ノートには残さない）
      const [pendingTableWrites, setPendingTableWrites] = useState<PendingPythonTableWrite[]>([]);
      const [writeProblems, setWriteProblems] = useState<(PythonWriteProblem | PythonTableWriteProblem | { reason: "tooLarge" })[]>([]);

      // 残した結果が読んだ表の、いまの中身のハッシュ（undefined は数える前。null は表が見つからない）
      const [inputsHash, setInputsHash] = useState<string | null | undefined>(undefined);
      const inputsKey = savedOutput?.inputs ? JSON.stringify(savedOutput.inputs) : "";
      useEffect(() => {
        const inputs: PythonOutputInputs | undefined = savedOutput?.inputs;
        if (!inputs) {
          setInputsHash(undefined);
          return;
        }
        let cancelled = false;
        let timer: ReturnType<typeof setTimeout> | null = null;
        const compute = (delay: number) => {
          if (timer) clearTimeout(timer);
          timer = setTimeout(() => {
            void pythonInputsDigest(readTables(), inputs.tables, inputs.skip).then((h) => {
              if (!cancelled) setInputsHash(h);
            });
          }, delay);
        };
        compute(0);
        // 表の編集に追従する（少し待って 1 回にまとめる）
        const off = subscribeEditorContentChange(props.editor, () => compute(400));
        return () => {
          cancelled = true;
          if (timer) clearTimeout(timer);
          off();
        };
        // 表の中身・名前の配り直し（データ表の素材が後から届く・表の改名）でも数え直す
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, [inputsKey, tableStore?.tableColumns, tableStore?.metas]);
      const tablesStale = !!savedOutput?.inputs && inputsHash !== undefined && inputsHash !== savedOutput.inputs.sha256;

      // 許した書き込みを宣言する（実際に表へ入れるのはホスト。計算ブロックの書き戻しと同じ口）。
      // 同じ列へほかのブロックが書いているときは譲る
      const writesKey = JSON.stringify([savedOutput?.writes ?? [], savedOutput?.tableWrites ?? []]);
      // 書き込み先の表の、いまの行の構成の印。値は実行したときの行の順なので、行が増減・並べ替えされたら
      // 宣言を止める（当て続けると値がほかの列とずれ、新しい行に手で入れた値も消える）。
      // ホストが次に表へ入れる前に止めたいので、本文が変わったその場で数える（待たない）
      const readRowSignatures = (): Map<string, string> => {
        const out = new Map<string, string>();
        const ed = props.editor as any;
        // 列ごとの書き込みと、表ごとの書き込みを全列に開いたもの
        const writes = pythonOutputColumnWrites(parsePythonOutput((ed.getBlock?.(props.block.id)?.props as { output?: unknown } | undefined)?.output));
        const byTable = new Map<string, TableText | null>();
        for (const w of writes) {
          if (!byTable.has(w.tableBlockId)) {
            const block = ed.getBlock?.(w.tableBlockId);
            const texts = block ? collectTableTexts([block], new Map([[w.tableBlockId, "t"]]), tableStoreRef.current?.calcWritebacks) : [];
            byTable.set(w.tableBlockId, texts[0] ?? null);
          }
          const table = byTable.get(w.tableBlockId);
          if (table) out.set(pythonWriteKey(w), pythonRowsCurrent(table, w.column, w.rows) ?? "");
        }
        return out;
      };
      const [rowSignatures, setRowSignatures] = useState<Map<string, string>>(() => new Map());
      useEffect(() => {
        if (!savedOutput?.writes?.length && !savedOutput?.tableWrites?.length) return;
        const refresh = () =>
          setRowSignatures((cur) => {
            const next = readRowSignatures();
            if (next.size === cur.size && [...next].every(([k, v]) => cur.get(k) === v)) return cur;
            return next;
          });
        refresh();
        return subscribeEditorContentChange(props.editor, refresh);
        // データ表の素材が後から届いたときも数え直す
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, [writesKey, tableStore?.tableColumns]);
      const declared = useMemo(
        () => pythonWritebackRequests(props.block.id, pythonOutputColumnWrites(savedOutput), tableStore?.calcWritebacks, rowSignatures),
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [writesKey, tableStore?.calcWritebacks, props.block.id, rowSignatures],
      );
      const requestsKey = JSON.stringify(declared.requests);
      useEffect(() => {
        const store = tableStoreRef.current;
        if (!store || !editable) return;
        store.setCalcWriteback(props.block.id, declared.requests.length > 0 ? declared.requests : null);
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, [requestsKey, editable]);
      // ブロックが消えたら宣言も消す（残ると列が保護されたままになる）
      useEffect(() => {
        const blockId = props.block.id;
        return () => {
          tableStoreRef.current?.setCalcWriteback(blockId, null);
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, []);

      // 残した結果の書き込み（列ごと・表ごと）を差し替える（許す・やめる）。保存形の上限を超えるなら何もしない
      const updateOutputWrites = (
        mutate: (cur: { writes: PythonOutputWrite[]; tableWrites: PythonOutputTableWrite[] }) => { writes: PythonOutputWrite[]; tableWrites: PythonOutputTableWrite[] },
      ): boolean => {
        const ed = props.editor as any;
        const current = parsePythonOutput((ed.getBlock?.(props.block.id)?.props as { output?: unknown } | undefined)?.output);
        if (!current) return false;
        const { writes: _prev, tableWrites: _prevTables, ...rest } = current;
        const next = mutate({ writes: current.writes ?? [], tableWrites: current.tableWrites ?? [] });
        if (!pythonWritesFit(next.writes, next.tableWrites)) return false;
        const text = stringifyPythonOutput({
          ...rest,
          ...(next.writes.length > 0 ? { writes: next.writes } : {}),
          ...(next.tableWrites.length > 0 ? { tableWrites: next.tableWrites } : {}),
        });
        if (text.length > PYTHON_OUTPUT_MAX_JSON_CHARS) return false;
        ed.updateBlock(props.block.id, { props: { output: text } });
        return true;
      };
      // 表の中身を見出し + 行で置き換える（表を保護している列も、自動処理として通す）。同じ中身なら何もしない
      const applyTableContent = (tableBlockId: string, headers: string[], rows: string[][]) => {
        const ed = props.editor as any;
        const block = ed.getBlock?.(tableBlockId);
        if (!block || block.type !== "table") return;
        const want = [headers, ...rows];
        // Python に渡したときと同じ読み方で比べる（違うと、触っていない上付きのセルを書き換えてしまう）
        const current: string[][] = (block.content?.rows ?? []).map((r: any, i: number) => (r.cells ?? []).map((c: any) => (i === 0 ? readCellText(c) : readCellDataText(c)).trim()));
        if (current.length === want.length && current.every((r, i) => r.length === want[i].length && r.every((c, j) => c === want[i][j].trim()))) return;
        const { columnWidths, ...rest } = block.content ?? {};
        const cellOf = (text: string) => (text === "" ? [] : [{ type: "text", text, styles: {} }]);
        const content = {
          ...rest,
          type: "tableContent",
          rows: want.map((r) => ({ cells: r.map(cellOf) })),
          ...(Array.isArray(columnWidths) && columnWidths.length === headers.length ? { columnWidths } : {}),
        };
        withProtectionBypass(() => ed.updateBlock(tableBlockId, { content }));
      };
      const allowWrite = (p: PendingPythonWrite) => {
        // 同じ表を表ごとに書く許しがあれば、列ごとの書き込みに切り替わる（二重に書かない）
        const ok = updateOutputWrites((cur) => ({
          writes: [
            ...cur.writes.filter((w) => !(w.tableBlockId === p.tableBlockId && w.column === p.column)),
            { tableBlockId: p.tableBlockId, column: p.column, texts: p.texts, rows: p.rows },
          ],
          tableWrites: cur.tableWrites.filter((w) => w.tableBlockId !== p.tableBlockId),
        }));
        setPendingWrites((cur) => cur.filter((w) => w !== p));
        if (!ok) setWriteProblems((cur) => [...cur, { reason: "tooLarge" }]);
      };
      // 表ごとの書き込みを許す。表が無ければ、このブロックの直後に新しい表を置いて名前を付ける
      // この画面で新しく置いた表の id（次の表を、これらの後ろに並べるため）
      const placedTablesRef = useRef<Set<string>>(new Set());
      const allowTableWrite = (p: PendingPythonTableWrite) => {
        const ed = props.editor as any;
        setPendingTableWrites((cur) => cur.filter((w) => w !== p));
        let tableBlockId = p.tableBlockId;
        let created = false;
        if (tableBlockId === null) {
          const cellOf = (text: string) => (text === "" ? [] : [{ type: "text", text, styles: {} }]);
          const rows = [p.headers, ...p.rows].map((r) => ({ cells: r.map(cellOf) }));
          // 置く場所: このブロックの直後。すでにこのブロックが表ごと書いている表（保存形の許した表 + この画面で置いた表）が
          // あれば、文書で最後のその表の後ろに置く（コードで書いた順に並ぶ。前に作った表の上へ割り込まない）。
          // 直後が続いているかには頼らず、文書全体から探す
          const owned = new Set<string>([
            ...placedTablesRef.current,
            ...(parsePythonOutput((ed.getBlock?.(props.block.id)?.props as { output?: unknown } | undefined)?.output)?.tableWrites ?? []).map(
              (w) => w.tableBlockId,
            ),
          ]);
          const flat: any[] = [];
          const walk = (list: any[]) => {
            for (const b of list ?? []) {
              flat.push(b);
              if (Array.isArray(b?.children)) walk(b.children);
            }
          };
          walk(ed.document ?? []);
          const selfIndex = flat.findIndex((b) => b?.id === props.block.id);
          let anchor: string = props.block.id;
          if (selfIndex >= 0) {
            for (let i = flat.length - 1; i > selfIndex; i--) {
              if (flat[i]?.type === "table" && owned.has(flat[i].id)) {
                anchor = flat[i].id;
                break;
              }
            }
          }
          // 置く直前に、いまの文書に同じ名前の表（キャプション・自動名・データ表。素材の読み込み前も含む）が無いか見直す。
          // 同名だと、文書順で先の表を指している参照が乗っ取られる
          const store = tableStoreRef.current;
          const taken = new Set(computeTableDisplayNames(ed.document ?? [], store ? store.getCaption : () => "").values());
          if (taken.has(p.table.trim()) || PYTHON_RESERVED_TABLE_NAMES.has(p.table.trim())) {
            setWriteProblems((cur) => [...cur, { table: p.table, reason: "nameTaken" }]);
            return;
          }
          const inserted = ed.insertBlocks?.([{ type: "table", content: { type: "tableContent", rows } }], anchor, "after");
          tableBlockId = inserted?.[0]?.id ?? null;
          if (tableBlockId === null) {
            setWriteProblems((cur) => [...cur, { reason: "tooLarge" }]);
            return;
          }
          created = true;
          placedTablesRef.current.add(tableBlockId);
          tableStoreRef.current?.setCaption(tableBlockId, p.table);
        }
        const id = tableBlockId;
        const entry: PythonOutputTableWrite = { tableBlockId: id, headers: p.headers, rows: p.rows };
        // 同じ表への列ごとの書き込みは、表ごとに置き換わる
        const ok = updateOutputWrites((cur) => ({
          writes: cur.writes.filter((w) => w.tableBlockId !== id),
          tableWrites: [...cur.tableWrites.filter((w) => w.tableBlockId !== id), entry],
        }));
        if (!ok) {
          if (created) ed.removeBlocks?.([id]);
          setWriteProblems((cur) => [...cur, { reason: "tooLarge" }]);
          return;
        }
        applyTableContent(id, p.headers, p.rows);
      };
      // 書き込み先のチップの × で止める（表の中身は残す）
      const stopChip = (chip: PythonWriteChip) => {
        updateOutputWrites((cur) =>
          chip.kind === "table"
            ? { writes: cur.writes, tableWrites: cur.tableWrites.filter((w) => w.tableBlockId !== chip.tableBlockId) }
            : {
                writes: cur.writes.filter((w) => !(w.tableBlockId === chip.tableBlockId && chip.columns.includes(w.column))),
                tableWrites: cur.tableWrites,
              },
        );
      };
      const tableNameOfId = (blockId: string): string | undefined => {
        for (const [name, id] of Object.entries(tableStore?.tableBlockIds ?? {})) if (id === blockId) return name;
        return undefined;
      };

      // 外部（取り込み・undo 等）で文が変わったら下書きも追従させる
      useEffect(() => {
        if (code !== committedRef.current) {
          committedRef.current = code;
          setDraft(code);
        }
      }, [code]);

      const commit = (value: string) => {
        committedRef.current = value;
        (props.editor as any).updateBlock(props.block, { props: { code: value } });
      };

      // 下書きを「これにする」: props.code だけを変える。実行はしない（出ていた結果・枠は古いコードのものなので外す）
      // 保存したコード（名前を付けて取っておき、ほかのノートへ写す）
      const savedCode = savedCodeStore.useSnapshot();
      const [savedOpen, setSavedOpen] = useState(false);
      const savedBtnRef = useRef<HTMLButtonElement>(null);
      const savedBoxRef = useRef<HTMLDivElement>(null);
      useEffect(() => {
        if (!savedOpen) return;
        // 別の端末で保存したものも見えるように、開くたびに読み直す
        void savedCodeStore.reload();
        const onDown = (e: MouseEvent) => {
          const target = e.target as Node;
          if (savedBtnRef.current?.contains(target) || savedBoxRef.current?.contains(target)) return;
          setSavedOpen(false);
        };
        const onKey = (e: KeyboardEvent) => {
          if (e.key === "Escape") setSavedOpen(false);
        };
        document.addEventListener("mousedown", onDown, true);
        document.addEventListener("keydown", onKey, true);
        return () => {
          document.removeEventListener("mousedown", onDown, true);
          document.removeEventListener("keydown", onKey, true);
        };
      }, [savedOpen]);
      /** 保存したコードをノートへ写す。書きかけのコードは上書きせず、下に新しいブロックとして入れる。動かさない */
      const insertSaved = (item: SavedPythonCode) => {
        setSavedOpen(false);
        if (draft.trim()) {
          (props.editor as any).insertBlocks([pythonBlockFor(item.code)], props.block, "after");
          return;
        }
        setDraft(item.code);
        commit(item.code);
      };
      const useDraft = () => {
        if (!aiDraft || !editable) return;
        const ed = props.editor as any;
        if (typeof ed.getBlock === "function" && !ed.getBlock(props.block.id)) return;
        const next = aiDraft.code.slice(0, PYTHON_MAX_CODE_CHARS);
        setDraft(next);
        commit(next);
        activeRunRef.current = 0;
        setRun({ kind: "idle" });
        // 採ったコードを読んでから「実行」できるように、開いたままにする
        setCodeOpen(true);
        clearPythonDraft(ed, props.block.id, aiDraft);
        // 来歴に「AI の下書きを確定」を 1 つ残す（書いたチャットのモデル名・会話は下書きが持ち回っている）
        reportAiDraftAdopt(ed, { blockId: props.block.id, kind: "python", model: aiDraft.model, chatId: aiDraft.chatId });
      };

      // 止める: 結果は残さない（前の結果を保つ）
      const stop = useCallback(() => {
        activeRunRef.current = 0;
        setRun({ kind: "idle" });
      }, []);

      // 同梱の端末: 実行の間だけ印を置く。前回の実行中に画面が落ちていたら、残った印で分かる
      const bundled = isPythonBundled();
      useEffect(() => {
        if (bundled && takePythonCrash(props.block.id)) setCrashed(true);
      }, [bundled, props.block.id]);
      useEffect(() => {
        if (bundled && run.kind === "running") return markPythonRunning(props.block.id);
      }, [bundled, run.kind, props.block.id]);

      // 時間切れ: 枠ごと外す（Worker が止まる）
      useEffect(() => {
        if (run.kind !== "running") return;
        const timer = setTimeout(() => {
          activeRunRef.current = 0;
          setRun({ kind: "problem", problem: "timeout" });
        }, PYTHON_RUN_TIMEOUT_MS);
        return () => clearTimeout(timer);
      }, [run.kind, run.kind === "running" ? run.runId : 0]);

      const start = () => {
        runIdRef.current += 1;
        const runId = runIdRef.current;
        activeRunRef.current = runId;
        // 終わったあとも、直してすぐ試せるように開いておく
        setCodeOpen(true);
        setCrashed(false);
        // 画面ごと落ちても編集が残るように、書き終えてから動かす。保存が遅い・失敗したときは待たずに動かす
        const saveFirst = bundled ? getPythonSaveFirstCallback(props.editor) : undefined;
        if (!saveFirst) return launch();
        const limit = new Promise<void>((resolve) => setTimeout(resolve, SAVE_FIRST_LIMIT_MS));
        void Promise.race([saveFirst().catch(() => {}), limit]).then(() => {
          if (activeRunRef.current === runId) launch();
        });
      };

      const launch = () => {
        // コードが表を使うときだけ、いまの表を写して渡す（使わないコードには何も渡さない）
        const texts = usesTables(code) ? readTables() : null;
        runTablesRef.current = texts ? { runId: runIdRef.current, texts } : null;
        setPendingWrites([]);
        setPendingTableWrites([]);
        setWriteProblems([]);
        setMissingPackages([]);
        setRun({
          kind: "running",
          runId: runIdRef.current,
          phase: null,
          code,
          tables: texts ? buildPythonTablesPayload(texts, code) : null,
        });
      };

      // 実行が終わったとき（成功・Python の例外とも）: 結果をノートに残す。図は素材として保存し、fileId で指す。
      // 読むだけの表示では残さない（その場で見せるだけ）。保存を待つ間に止めた・別の実行を始めたときは書かない
      const finishRun = async (runId: number, ranCode: string, result: PythonResult) => {
        if (activeRunRef.current !== runId) return;
        setMissingPackages(result.missing ?? []);
        if (!editable) {
          setRun({ kind: "done", runId, result, saveFailed: false });
          return;
        }
        setRun({ kind: "done", runId, result, saveFailed: false });
        try {
          const images: PythonOutputImage[] = [];
          if (result.images.length > 0) {
            const upload = getMcpAppUploadCallback(props.editor);
            if (!upload) throw new Error("no asset storage");
            for (let i = 0; i < result.images.length; i++) {
              const size = pngSizeOfBase64(result.images[i]);
              if (!size) throw new Error("bad figure");
              const { fileId } = await upload(pngFileOfBase64(result.images[i], `python-figure-${i + 1}.png`));
              images.push({ fileId, ...size });
            }
          }
          const sha = await sha256Hex(ranCode);
          // 読んだ表: 渡した写しのハッシュを残す（あとで表が変わったら「古い」と分かる）。
          // 今回書いた列はハッシュから除く（書いた直後に自分で「古い」にならないように）
          const snapshot = runTablesRef.current?.runId === runId ? runTablesRef.current.texts : null;
          let inputs: PythonOutputInputs | undefined;
          // 表ごと置き換える表は読んだ表に数えない（置き換えた表は、読んだときの中身と必ず違うため）
          const wholeNames = new Set((result.tableWrites ?? []).map((w) => w.table));
          const readNames = (result.reads ?? []).filter((n) => snapshot?.some((t) => t.name === n) && !wholeNames.has(n));
          if (snapshot && readNames.length > 0) {
            const skip = (result.writes ?? []).map((w) => [w.table, w.column] as [string, string]);
            const digest = await pythonInputsDigest(snapshot, readNames, skip);
            if (digest) inputs = { sha256: digest, tables: readNames, skip };
          }
          if (activeRunRef.current !== runId) return;
          const ed = props.editor as any;
          if (typeof ed.getBlock === "function" && !ed.getBlock(props.block.id)) return;
          const prevRaw = (ed.getBlock?.(props.block.id)?.props as { output?: unknown } | undefined)?.output;
          // 表への書き込み: 例外で終わった実行のぶんは使わない（途中までの値を表に入れない）。
          // 既に許した列は値を差し替え、まだ許していない列は利用者に聞く（押すまで表には入らない）
          const prevOutput = parsePythonOutput(prevRaw);
          const approvedBefore = prevOutput?.writes ?? [];
          const tableApprovedBefore = prevOutput?.tableWrites ?? [];
          let writes = approvedBefore;
          let tableWrites = tableApprovedBefore;
          let replaced: PythonOutputTableWrite[] = [];
          let pending: PendingPythonWrite[] = [];
          let pendingTables: PendingPythonTableWrite[] = [];
          const problems: (PythonWriteProblem | PythonTableWriteProblem | { reason: "tooLarge" })[] = [];
          if (!result.error && ((result.writes?.length ?? 0) > 0 || (result.tableWrites?.length ?? 0) > 0)) {
            let nextWrites = approvedBefore;
            let nextTables = tableApprovedBefore;
            let nextReplaced: PythonOutputTableWrite[] = [];
            if (result.writes && result.writes.length > 0) {
              const plan = planPythonWrites({
                writes: result.writes,
                tables: snapshot ?? [],
                approved: approvedBefore,
                declarations: tableStoreRef.current?.calcWritebacks,
              });
              pending = plan.pending;
              problems.push(...plan.problems);
              nextWrites = plan.approved;
            }
            if (result.tableWrites && result.tableWrites.length > 0) {
              const plan = planPythonTableWrites({ tableWrites: result.tableWrites, tables: snapshot ?? [], approved: tableApprovedBefore });
              pendingTables = plan.pending;
              problems.push(...plan.problems);
              nextTables = plan.approved;
              nextReplaced = plan.replaced;
            }
            // 同じ表を列ごと・表ごとの両方で書かない: 今回の実行がしたほうに揃える
            const idOf = new Map((snapshot ?? []).map((t) => [t.name, t.blockId]));
            const wholeIds = new Set(nextReplaced.map((w) => w.tableBlockId));
            const columnIds = new Set(
              (result.writes ?? [])
                .map((w) => idOf.get(w.table))
                .filter((id): id is string => !!id && nextWrites.some((a) => a.tableBlockId === id)),
            );
            nextWrites = nextWrites.filter((w) => !wholeIds.has(w.tableBlockId));
            nextTables = nextTables.filter((w) => !columnIds.has(w.tableBlockId));
            if (!pythonWritesFit(nextWrites, nextTables)) problems.push({ reason: "tooLarge" });
            else {
              writes = nextWrites;
              tableWrites = nextTables;
              replaced = nextReplaced;
            }
          }
          const build = (w: PythonOutputWrite[], tw: PythonOutputTableWrite[]) =>
            stringifyPythonOutput(
              buildPythonOutput({
                result,
                images,
                codeSha256: sha,
                runtimeVersion: runtime.state?.version || "unknown",
                inputs,
                writes: w,
                tableWrites: tw,
              }),
            );
          let outputText = build(writes, tableWrites);
          if (outputText.length > PYTHON_OUTPUT_MAX_JSON_CHARS && (writes !== approvedBefore || tableWrites !== tableApprovedBefore)) {
            // 出力と合わせて保存形の上限を超えるなら、今回の値は入れない（前に許した列・表の値のまま）
            outputText = build(approvedBefore, tableApprovedBefore);
            replaced = [];
            problems.push({ reason: "tooLarge" });
          }
          // それでも超えるなら残さない（超えた形で残すと、読み直したとき結果も許した書き込みも読めなくなる）。
          // 前の結果と許した書き込みはそのまま残り、画面には「残せなかった」と出る
          if (outputText.length > PYTHON_OUTPUT_MAX_JSON_CHARS) throw new Error("output too large to keep");
          // 置き換える前の結果の図（新しい結果にも出るもの = 内容の重複排除で同じ素材になった図は除く）
          const prevIds = pythonOutputImageIds(prevRaw);
          const nextIds = new Set(images.map((i) => i.fileId));
          const dropped = [...new Set(prevIds)].filter((id) => !nextIds.has(id) && !id.startsWith("shared-blob:"));
          ed.updateBlock(props.block.id, { props: { output: outputText } });
          // 許した表は、今回の結果で中身を置き換える（今回書かれなかった許した表には触らない）
          for (const r of replaced) applyTableContent(r.tableBlockId, r.headers, r.rows);
          // 読んだ・書こうとした表に名前が無ければ、いまの自動名（「表 N」）を名前として固定する。
          // 自動名は表の増減や表示言語で変わるので、コードに書いた名前が別の表を指さないように（計算ブロックと同じ）
          const store = tableStoreRef.current;
          if (store && snapshot) {
            const used = new Set([...readNames, ...(result.writes ?? []).map((w) => w.table), ...wholeNames]);
            for (const t of snapshot) {
              if (used.has(t.name) && !store.getCaption(t.blockId)) store.setCaption(t.blockId, t.name);
            }
          }
          setPendingWrites(pending);
          setPendingTableWrites(pendingTables);
          setWriteProblems(problems);
          setRun((cur) => (cur.kind === "done" && cur.runId === runId ? { kind: "idle" } : cur));
          // 使われなくなった図を一覧から隠す（消さない）。失敗しても結果の保存は成り立っている
          const archive = getPythonArchiveUnusedCallback(props.editor);
          if (archive && dropped.length > 0) {
            void archive(dropped).catch((err) => console.warn("使われなくなった図をアーカイブできませんでした:", err));
          }
        } catch (err) {
          console.warn("Python の実行結果をノートに残せませんでした:", err);
          setRun((cur) => (cur.kind === "done" && cur.runId === runId ? { ...cur, saveFailed: true } : cur));
        }
      };

      const writeChips = useMemo(
        () => pythonWriteChips(savedOutput?.writes ?? [], savedOutput?.tableWrites ?? []),
        [savedOutput],
      );
      const chipState = (chip: PythonWriteChip) => {
        const hit = (y: PythonOutputWrite) => y.tableBlockId === chip.tableBlockId && chip.columns.includes(y.column);
        return { paused: declared.paused.some(hit), yielded: declared.yielded.some(hit) };
      };
      // 閉じているときの書き込み先は、書けていないもの（知らせが要る）と、ほかに見せる結果が無いときだけ出す
      const onlyWrites = !!savedOutput && !savedOutput.stdout.trim() && !savedOutput.repr && savedOutput.images.length === 0;
      const shownChips = folded && !onlyWrites ? writeChips.filter((c) => chipState(c).paused || chipState(c).yielded) : writeChips;
      const installed = runtime.state?.installed === true;
      const running = run.kind === "running";
      const rt = runtime.state;

      return (
        <div
          ref={shellRef}
          data-test="python-block"
          data-folded={folded ? "true" : undefined}
          contentEditable={false}
          style={folded ? styles.foldedShell : styles.shell}
        >
          {!folded && <div style={styles.header}>
            <span style={styles.title}>
              <Terminal size={14} strokeWidth={2} />
              Python
            </span>
            <span style={styles.buttons} data-python-ui="true">
              {editable && askAi && aiAvailable && (
                <button
                  type="button"
                  onClick={() => askAi(props.block.id, code)}
                  aria-label={t("python.askAi.label")}
                  data-tooltip={t("python.askAi.label")}
                  data-tooltip-usage={t("python.askAi.hint")}
                  style={styles.smallButton}
                  data-test="python-ask-ai"
                >
                  <Sparkles size={11} strokeWidth={2} /> {t("python.askAi.label")}
                </button>
              )}
              {editable && savedCodeStore.available() && (
                <button
                  ref={savedBtnRef}
                  type="button"
                  onClick={() => setSavedOpen((v) => !v)}
                  aria-expanded={savedOpen}
                  data-tooltip={savedOpen ? undefined : t("python.saved.title")}
                  data-tooltip-usage={savedOpen ? undefined : t("python.saved.hint")}
                  style={styles.smallButton}
                  data-test="python-saved-btn"
                >
                  <Library size={11} strokeWidth={2} /> {t("python.saved.title")}
                </button>
              )}
              {savedOpen && (
                <AnchoredPortal
                  anchor={savedBtnRef.current}
                  placement="bottom-end"
                  containerRef={savedBoxRef}
                  style={styles.savedBox}
                  data-test="python-saved"
                >
                  <SavedCodePanel
                    saved={savedCode.definitions}
                    status={savedCode.status}
                    code={draft}
                    onInsert={insertSaved}
                    onSave={savePythonCode}
                    onDelete={savedCodeStore.remove}
                  />
                </AnchoredPortal>
              )}
              {editable && !draft.trim() && (
                <button
                  type="button"
                  onClick={() => {
                    setDraft(PYTHON_EXAMPLE);
                    commit(PYTHON_EXAMPLE);
                  }}
                  style={styles.smallButton}
                >
                  {t("python.insertExample")}
                </button>
              )}
              {running ? (
                <button type="button" onClick={stop} style={styles.smallButton} data-test="python-stop">
                  <Square size={11} strokeWidth={2} /> {t("python.stop")}
                </button>
              ) : (
                <button
                  type="button"
                  onClick={start}
                  disabled={!supported || !installed || !code.trim()}
                  style={{ ...styles.smallButton, ...(!supported || !installed || !code.trim() ? styles.disabled : null) }}
                  data-test="python-run"
                >
                  <Play size={11} strokeWidth={2} /> {t("python.run")}
                </button>
              )}
              {closable && (
                <button
                  type="button"
                  onClick={() => toggleCode(false)}
                  style={styles.smallButton}
                  data-python-close
                  data-test="python-close-code"
                >
                  {t("python.closeCode")}
                </button>
              )}
            </span>
          </div>}

          {editable && aiDraft && (
            <PythonDraftView
              currentCode={code}
              draft={aiDraft}
              onUse={useDraft}
              onDiscard={() => clearPythonDraft(props.editor, props.block.id)}
            />
          )}

          {folded ? null : editable ? (
            <HighlightedCodeEditor
              value={draft}
              ariaLabel={t("python.codeLabel")}
              placeholder={t("python.codePlaceholder")}
              maxLength={PYTHON_MAX_CODE_CHARS}
              onChange={(value) => {
                // 書いている途中で閉じない（AI の下書きで一時的に開いていたときも）
                setCodeOpen(true);
                setDraft(value);
                // 入力のたびに永続化する（保存漏れを作らない）
                commit(value);
              }}
            />
          ) : (
            <HighlightedCodeView code={code} style={styles.code} />
          )}

          {folded ? null : !supported ? (
            <div style={styles.note} role="note">{t("python.unsupportedPlatform")}</div>
          ) : !runtime.loaded ? null : rt === null ? (
            <div style={styles.note} role="note">{t("python.unreachable")}</div>
          ) : !rt.installed ? (
            <div style={styles.install}>
              <button
                type="button"
                onClick={() => void runtime.install()}
                disabled={rt.installing}
                style={{ ...styles.smallButton, ...(rt.installing ? styles.disabled : null) }}
                data-test="python-install"
              >
                {rt.installing ? t("python.installing") : t("python.install")}
              </button>
              {rt.installing && rt.progress && rt.progress.total > 0 && (
                <span style={styles.note}>
                  {Math.min(100, Math.round((rt.progress.received / rt.progress.total) * 100))}%
                </span>
              )}
              {(rt.error || runtime.startError) && (
                <span style={styles.error} role="alert">{t("python.installFailed")}</span>
              )}
            </div>
          ) : null}

          {run.kind === "running" && (
            <>
              <div style={styles.note} role="status" data-test="python-phase">
                {run.phase === "loading-packages"
                  ? t("python.phase.loadingPackages")
                  : run.phase === "running"
                    ? t("python.phase.running")
                    : t("python.phase.loadingRuntime")}
              </div>
              <PythonRunFrame
                key={run.runId}
                code={run.code}
                tables={run.tables}
                onPhase={(phase) =>
                  setRun((cur) => (cur.kind === "running" && cur.runId === run.runId ? { ...cur, phase } : cur))
                }
                onResult={(result) => {
                  // 実行中のこの枠の結果だけ受ける（止めた・時間切れ・別の実行の結果は捨てる）
                  if (activeRunRef.current !== run.runId || finishedRunRef.current === run.runId) return;
                  finishedRunRef.current = run.runId;
                  void finishRun(run.runId, run.code, result);
                }}
                onProblem={(problem) => {
                  // 枠に届かない・遷移した: 結果は残さない（前の結果を保つ）
                  if (activeRunRef.current === run.runId) activeRunRef.current = 0;
                  setRun((cur) =>
                    cur.kind === "running" && cur.runId === run.runId ? { kind: "problem", problem } : cur,
                  );
                }}
              />
            </>
          )}

          {crashed && run.kind === "idle" && (
            <div style={styles.note} role="note" data-test="python-crashed">{t("python.crashed")}</div>
          )}

          {run.kind === "problem" && (
            <div style={styles.note} role="note" data-test="python-problem">
              {run.problem === "timeout"
                ? t("python.timeout", { seconds: String(PYTHON_RUN_TIMEOUT_MS / 1000) })
                : run.problem === "unreachable"
                  ? t("python.unreachable")
                  : run.problem === "lost"
                    ? t("mcpApp.frameLost")
                    : t("python.navigated")}
            </div>
          )}

          {run.kind !== "running" && missingPackages.length > 0 && (
            <div style={styles.note} role="note" data-test="python-missing">
              {t(isPythonBundled() ? "python.missing.bundled" : "python.missing.download", { names: missingPackages.join(", ") })}
            </div>
          )}

          {run.kind === "done" && (
            <>
              <PythonOutput result={run.result} />
              {run.saveFailed && <div style={styles.note} role="note" data-test="python-save-failed">{t("python.output.saveFailed")}</div>}
            </>
          )}

          {/* 残した結果: 実行中でなければ出す（共有ノート・読むだけの表示でも。実行はしない） */}
          {run.kind !== "running" && run.kind !== "done" && savedOutput && (
            <SavedOutputView
              output={savedOutput}
              stale={codeHash !== null && isOutputStale(savedOutput, codeHash)}
              tablesStale={tablesStale}
              folded={folded}
            />
          )}

          {run.kind !== "running" && savedOutput && (
            <PythonCaption
              caption={caption}
              editable={editable}
              editing={captionEditing}
              onEditing={setCaptionEditing}
              onChange={(value) => (props.editor as any).updateBlock(props.block.id, { props: { caption: value } })}
            />
          )}

          {/* 表への書き込み: 許しを待つもの・書けなかった宛先・許した列（やめられる） */}
          {editable && run.kind !== "running" && pendingWrites.map((p) => (
            <div key={`${p.tableBlockId}-${p.column}`} style={styles.writeRow} role="group" data-test="python-write-ask">
              <span style={styles.note}>{t("python.write.ask", { table: p.table, column: p.column })}</span>
              <button type="button" onClick={() => allowWrite(p)} style={styles.smallButton} data-test="python-write-allow">
                {t("python.write.allow")}
              </button>
              <button
                type="button"
                onClick={() => setPendingWrites((cur) => cur.filter((w) => w !== p))}
                style={styles.smallButton}
                data-test="python-write-deny"
              >
                {t("python.write.deny")}
              </button>
            </div>
          ))}
          {editable && run.kind !== "running" && pendingTableWrites.map((p) => (
            <div key={`table-${p.table}`} style={styles.writeRow} role="group" data-test="python-table-write-ask">
              <span style={styles.note}>
                {t(p.tableBlockId === null ? "python.tableWrite.askNew" : "python.tableWrite.askReplace", {
                  table: p.table,
                  rows: String(p.rows.length),
                  cols: String(p.headers.length),
                })}
              </span>
              <button type="button" onClick={() => allowTableWrite(p)} style={styles.smallButton} data-test="python-write-allow">
                {t("python.write.allow")}
              </button>
              <button
                type="button"
                onClick={() => setPendingTableWrites((cur) => cur.filter((w) => w !== p))}
                style={styles.smallButton}
                data-test="python-write-deny"
              >
                {t("python.write.deny")}
              </button>
            </div>
          ))}
          {run.kind !== "running" && writeProblems.map((p, i) => (
            <div key={i} style={styles.note} role="note" data-test="python-write-problem">
              {p.reason === "tooLarge"
                ? t("python.write.tooLarge")
                : p.reason === "dataTable" || p.reason === "reservedName" || p.reason === "nameTaken"
                  ? t(`python.write.${p.reason}`, { table: p.table })
                  : t(`python.write.${p.reason}`, { table: p.table, column: "column" in p ? p.column : "" })}
            </div>
          ))}
          {run.kind !== "running" && shownChips.length > 0 && (
            <div style={styles.writeRow} data-test="python-write-targets">
              {shownChips.map((chip) => {
                const name = tableNameOfId(chip.tableBlockId) ?? t("python.write.missingTable");
                const label = chip.kind === "column" ? `${name}.${chip.columns[0]}` : name;
                const { paused, yielded } = chipState(chip);
                return (
                  <span key={chip.key} style={styles.writeChip} data-test="python-write-target">
                    {paused
                      ? t("python.write.paused", { target: label })
                      : yielded
                        ? t("python.write.yielded", { target: label })
                        : chip.kind === "table"
                          ? t("python.write.targetTable", { table: name })
                          : chip.kind === "columns"
                            ? t("python.write.targetColumns", { table: name, n: String(chip.columns.length) })
                            : t("python.write.target", { target: label })}
                    {editable && (
                      <button
                        type="button"
                        onClick={() => stopChip(chip)}
                        aria-label={t("python.write.stop")}
                        data-tooltip={t("python.write.stop")}
                        data-tooltip-usage={t("python.write.stopHint")}
                        style={styles.chipButton}
                        data-test="python-write-stop"
                      >
                        <X size={11} strokeWidth={2} />
                      </button>
                    )}
                  </span>
                );
              })}
            </div>
          )}

          {/* 閉じているときの下の 1 行: 何で作った結果か・コードを開く */}
          {folded && savedOutput && (
            <div style={styles.foot} data-test="python-foot">
              <span style={styles.title} title={pythonEnvLabel(savedOutput)}>
                <Terminal size={12} strokeWidth={2} />
                {t("python.ranAt", { when: pythonRanAtLabel(savedOutput) })}
                {savedOutput.stderr.trim() !== "" && <span data-test="python-has-warnings"> · {t("python.hasWarnings")}</span>}
              </span>
              {/* 押し始めでキャプションの欄を閉じない（欄が消えて行がずれ、1 回目の押しが外れる） */}
              <span style={styles.buttons} data-python-ui="true" onMouseDown={(e) => e.preventDefault()}>
                {editable && !caption.trim() && !captionEditing && (
                  <button
                    type="button"
                    onClick={() => setCaptionEditing(true)}
                    className="gph-python-add-caption"
                    style={styles.smallButton}
                    data-test="python-add-caption"
                  >
                    {t("chart.quickAddCaption")}
                  </button>
                )}
                <button
                  ref={openCodeRef}
                  type="button"
                  onClick={() => toggleCode(true)}
                  aria-expanded={false}
                  style={styles.smallButton}
                  data-test="python-open-code"
                >
                  {t("python.openCode")}
                </button>
              </span>
            </div>
          )}
        </div>
      );
    },
  }
);

/** 出力。テキストは React のテキストとして、画像は検証済みの base64 だけを <img> に */
function PythonOutput({ result }: { result: PythonResult }) {
  const empty = !result.stdout && !result.stderr && !result.error && !result.repr && result.images.length === 0;
  return (
    <div style={styles.output} data-test="python-output">
      {result.stdout && <pre style={styles.pre} data-test="python-stdout">{result.stdout}</pre>}
      {result.repr && <pre style={styles.pre} data-test="python-repr">{`→ ${result.repr}`}</pre>}
      {result.images.map((b64, i) => (
        <img key={i} src={`data:image/png;base64,${b64}`} alt={`${t("python.figure")} ${i + 1}`} style={styles.image} data-test="python-image" />
      ))}
      {result.stderr && <pre style={{ ...styles.pre, ...styles.errorText }} data-test="python-stderr">{result.stderr}</pre>}
      {result.error && <pre style={{ ...styles.pre, ...styles.errorText }} data-test="python-error">{result.error}</pre>}
      {empty && <div style={styles.note}>{t("python.noOutput")}</div>}
    </div>
  );
}

const pythonRanAtLabel = (output: SavedPythonOutput): string =>
  new Date(output.ranAt).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

/** 動かした環境（Pyodide の版と、コードが import したライブラリ） */
const pythonEnvLabel = (output: SavedPythonOutput): string =>
  [output.runtime.replace(/^pyodide/, "Pyodide"), ...importedPackageLabels(output)].join(" · ");

/** 残した結果。folded のときは結果だけを見せる（日時は下の 1 行へ・標準エラーは「警告あり」に縮める）。上に「最後の実行 …」の 1 行、コードが変わっていれば注意を添える。テキストは React のテキストとして、図は素材の fileId から既存の画像の解決経路で出す */
function SavedOutputView({
  output,
  stale,
  tablesStale,
  folded,
}: {
  output: SavedPythonOutput;
  stale: boolean;
  tablesStale: boolean;
  folded: boolean;
}) {
  const empty = !output.stdout && !output.stderr && !output.error && !output.repr && output.images.length === 0;
  const pre = folded ? { ...styles.pre, ...styles.foldedPre } : styles.pre;
  // 標準エラーしか無い結果は、閉じていても中身を出す（空に見えるため）
  const showStderr = !folded || !(output.stdout.trim() || output.repr || output.images.length > 0);
  return (
    <div style={styles.output} data-test="python-saved-output">
      {!folded && (
        <div style={styles.note} data-test="python-last-run">
          {t("python.output.lastRun", { when: pythonRanAtLabel(output), env: pythonEnvLabel(output) })}
        </div>
      )}
      {stale && <div style={styles.note} role="note" data-test="python-output-stale">{t("python.output.stale")}</div>}
      {tablesStale && <div style={styles.note} role="note" data-test="python-tables-stale">{t("python.output.tablesStale")}</div>}
      {output.stdout && <pre style={pre} data-test="python-stdout">{output.stdout}</pre>}
      {output.repr && <pre style={pre} data-test="python-repr">{`→ ${output.repr}`}</pre>}
      {output.images.map((im, i) => (
        <div key={`${im.fileId}-${i}`} style={folded ? styles.foldedFigure : undefined}>
          <McpAppSnapshot fileId={im.fileId} alt={`${t("python.figure")} ${i + 1}`} />
        </div>
      ))}
      {output.stderr && showStderr && <pre style={{ ...styles.pre, ...styles.errorText }} data-test="python-stderr">{output.stderr}</pre>}
      {output.error && <pre style={{ ...styles.pre, ...styles.errorText }} data-test="python-error">{output.error}</pre>}
      {empty && <div style={styles.note}>{t("python.noOutput")}</div>}
    </div>
  );
}

const MONO = "ui-monospace, SFMono-Regular, Menlo, monospace";

const styles: Record<string, React.CSSProperties> = {
  shell: {
    display: "flex",
    flexDirection: "column",
    gap: 8,
    position: "relative",
    width: "100%",
    padding: "10px 12px",
    borderRadius: 8,
    background: "var(--color-muted)",
    border: "1px solid var(--color-border)",
  },
  // 結果だけのとき: 本文の図と同じに、枠も塗りも付けない
  foldedShell: { display: "flex", flexDirection: "column", gap: 6, position: "relative", width: "100%", padding: "4px 0" },
  foldedFigure: { display: "flex", justifyContent: "center" },
  foldedPre: { padding: 0, background: "transparent" },
  foot: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    flexWrap: "wrap",
    gap: 8,
    fontSize: 11,
    color: "var(--color-muted-foreground)",
  },
  header: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
    fontSize: 12,
    color: "var(--color-muted-foreground)",
  },
  title: { display: "inline-flex", alignItems: "center", gap: 6 },
  buttons: { display: "inline-flex", alignItems: "center", justifyContent: "flex-end", flexWrap: "wrap", gap: 6 },
  savedBox: {
    // 位置は AnchoredPortal（position:fixed・画面に収める）が決める
    display: "flex",
    flexDirection: "column",
    width: 380,
    maxWidth: "calc(100vw - 16px)",
    maxHeight: 420,
    borderRadius: 6,
    background: "var(--color-card)",
    border: "1px solid var(--color-border)",
    boxShadow: "0 4px 12px rgba(0, 0, 0, 0.08)",
  },
  smallButton: {
    display: "inline-flex",
    alignItems: "center",
    gap: 4,
    padding: "2px 8px",
    fontSize: 11,
    borderRadius: 6,
    border: "1px solid var(--color-border)",
    background: "var(--color-card)",
    color: "var(--color-muted-foreground)",
    cursor: "pointer",
  },
  disabled: { opacity: 0.5, cursor: "not-allowed" },
  code: {
    margin: 0,
    padding: "8px 10px",
    maxHeight: 320,
    overflow: "auto",
    borderRadius: 6,
    background: "var(--color-card)",
    fontFamily: MONO,
    fontSize: 13,
    color: "var(--color-foreground)",
    whiteSpace: "pre",
  },
  install: { display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" },
  note: { fontSize: 12, color: "var(--color-muted-foreground)" },
  error: { fontSize: 12, color: "var(--color-error)" },
  errorText: { color: "var(--color-error)" },
  output: { display: "flex", flexDirection: "column", gap: 6 },
  writeRow: { display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" },
  writeChip: {
    display: "inline-flex",
    alignItems: "center",
    gap: 4,
    padding: "1px 4px 1px 8px",
    fontSize: 11,
    borderRadius: 9,
    border: "1px solid var(--color-border)",
    color: "var(--color-muted-foreground)",
  },
  chipButton: {
    display: "inline-flex",
    alignItems: "center",
    padding: 2,
    border: 0,
    borderRadius: 6,
    background: "transparent",
    color: "var(--color-muted-foreground)",
    cursor: "pointer",
  },
  pre: {
    margin: 0,
    padding: "8px 10px",
    maxHeight: 320,
    overflow: "auto",
    borderRadius: 6,
    background: "var(--color-card)",
    fontFamily: MONO,
    fontSize: 13,
    color: "var(--color-foreground)",
    whiteSpace: "pre-wrap",
    wordBreak: "break-word",
  },
  image: { maxWidth: "100%", height: "auto", borderRadius: 6, background: "#fff" },
};
