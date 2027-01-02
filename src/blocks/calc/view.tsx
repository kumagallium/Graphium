// 計算ブロック（Numi 風のライブ計算ノート）
//
// 1 行 1 式のテキストを書くと、右側に評価結果がライブ表示される。
// 材料科学の秤量計算のような「Excel を開くほどではないが電卓では足りない」
// 計算をノートの中で完結させるためのブロック。
//
//   target = 5 g
//   BaCO3 = 197.34 g/mol
//   TiO2 = 79.87 g/mol
//   target / (197.34 + 79.87) * 197.34      → 3.5595 g
//
// 設計上の決め事:
// - ふだんは式を数式の見た目で並べ（calc-formula-view.tsx。1 つの値は式の右）、列と近似は
//   その下の表で見せる（calc-table-view.tsx）。行を押すか「編集」で、式の欄が開く。
//   共有フォルダの他人のノートは、開いただけでは評価しない（式と保存された値を見せる）
// - 変数は、props.scope が "note" のブロックどうしで、上から下へだけ受け渡す（chain.ts）。
//   scope の無いブロック（それより前に作ったもの）は、今までどおりブロック内で閉じる。
//   ほかに読めるのは「名前を付けた表の列」で、`table["秤量表"]["質量"]` や
//   `col("秤量表", "質量")` として読める（table-scope.ts）。
//   表の側には式も結果も書き込まない — 参照は評価時に片方向で解決するだけ
// - props には式（source）と評価スナップショット（results）の両方を保存する。
//   式だけだと、mathjs のバージョン差や将来の関数変更で「当時の値」が
//   再現できなくなる。実験ノートとしては評価時の値が一次記録になる。
// - mathjs は評価が初めて走る瞬間に動的 import する（mathjs-loader）
// - 式の値の計算は Web Worker で時間を切って行う（eval-client.ts）。画面のスレッドでは、
//   式を解析して数式の見た目を作るだけ
// - 配色は design.md のトークン（--color-*）のみを使う

import { useImeEnterGuard } from "../../hooks/use-ime-enter-guard";
import type { Transaction } from "prosemirror-state";
import { createReactBlockSpec } from "@blocknote/react";
import { useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { Calculator, Check, ChevronRight, ExternalLink, HelpCircle, Library, Sigma } from "lucide-react";
import { AnchoredPortal } from "../../ui/anchored-portal";
import { revealStepTable } from "../step/reveal";
import { sliceView, type CalcView } from "./table-view";
import { CalcStoppedError, evaluateCalcView } from "./eval-client";
import { calcExportText } from "./to-markdown";
import { ExternalCode } from "../external-code";
import {
  calcInputsChanged,
  noteCalcInputs,
  pendingDataTableNames,
  readCalcInputs,
  shouldWaitForTables,
  unseenCalcInputs,
  type CalcInputs,
} from "./stale-results";
import { CalcTableView } from "./calc-table-view";
import { CalcLineageRow } from "./calc-lineage-row";
import { calcLineageOf } from "./provenance";
import { calcChartTable } from "./chart-table";
import type { CalcChartTable } from "../../features/table-meta/types";
import { CALC_UNITS_HEADER, headerUnitsOf } from "./header-unit";
import { borrowedLines, CALC_SCOPE_NOTE, collectCalcSources, definedBy, sourcesAbove } from "./chain";
import { CalcFormulaView } from "./calc-formula-view";
import { formulaLines, tablesRead, type FormulaLine, type FormulaMath } from "./formula-tex";
import { mathBlocksOf, mathHtml, mathLatexOf, mathPlainText, writeMathClipboard } from "./copy-as-math";
import { loadMathJs } from "./mathjs-loader";
import { CalcShelfPanel } from "./calc-shelf-panel";
import {
  applyDefinitionSuggestion,
  computeDefinitionSuggestion,
  definedNames,
  definitionLabel,
  placeableBlock,
  placeableLines,
  placeDefinition,
  type CalcDefinition,
  type CalcDefinitionDraft,
} from "./shelf";
import { calcShelfAvailable, deleteCalcDefinition, saveCalcDefinition, useCalcDefinitions } from "./shelf-store";
import { DiagramAutoLoadContext } from "../diagram/auto-load";
import {
  parseCalcResults,
  type CalcLineResult,
  type CalcReferenceCheck,
} from "./engine";
import {
  assignedVariableOf,
  extractReadColumns,
  extractReadCells,
  skipRowsFor,
  parseCalcTargets,
  type CalcTargets,
  type CalcWritebackRequest, autoVariableName } from "./writeback";
import { applyCalcSuggestion, computeCalcSuggestion, insertCalcFunction, type CalcSuggestion } from "./suggest";
import {
  CALC_FUNCTION_GROUPS,
  CALC_FUNCTIONS,
  calcFunctionDescKey,
  calcFunctionSigKey,
} from "./functions";
import { openExternalUrl } from "../../lib/external-link";
import { buildTableIndex, collectTableColumns, collectTableRowNames } from "./table-scope";
import { dataTableLoadState, subscribeDataTableData } from "../data-table/data";
import { computeTableDisplayNames } from "../../features/table-meta/auto-name";
import { useTableMetaStoreOptional } from "../../features/table-meta/store";
// BlockNote の render は React ツリー外でも呼ばれ得るため Context 不要の t を使う
import { getLocale, t, useLocaleSubscription } from "../../i18n";
import { setCalcTranslator } from "./engine";
/** これより行の多い計算は、数式の見た目にしない（式の文字のまま見せる） */
const FORMULA_LINES_MAX = 400;

import { CalcSourceEditor, labelColumnWidth, type CalcLineExtra, type CalcSourceEditorHandle } from "./source-editor";
import { ownGet, ownSet } from "../../lib/own-table";

// エンジンの結果の文言（エラー・外挿の警告）を、利用者の言語で出す
setCalcTranslator(t);

/** 「?」の一覧から開くマニュアルの計算の節（言語ごと） */
function calcManualUrl(): string {
  const base = "https://kumagallium.github.io/Graphium/manual/";
  return getLocale() === "ja" ? `${base}ja/notes-and-editor#calculations` : `${base}notes-and-editor#calculations`;
}

export const CalcBlock = createReactBlockSpec(
  {
    type: "calc" as const,
    propSchema: {
      // 1 行 1 式のソーステキスト
      source: { default: "" },
      // 最終評価スナップショット（CalcLineResult[] の JSON）。
      // 読み取り専用表示や、評価エンジン読込前の初期表示に使う。
      results: { default: "" },
      // 表への書き戻し先（CalcTargets の JSON）。変数名 → { tableBlockId, column }
      targets: { default: "" },
      // 計算ブロックの名前。表側のバッジ「列 ← 名前」や参照の目印に使う
      name: { default: "" },
      // 変数を受け渡す範囲。"note" ならノートの中の計算ブロックどうしで上から下へ渡す。
      // 空はブロック内で閉じる（この項目より前に作ったブロック）
      scope: { default: "" },
      // 表の見出しに書いた単位の扱い。"header" なら、`抵抗率 (mΩ cm)` の列を mΩ cm の値として読む。
      // 空は、単位の無い数として読む（この項目より前に作ったブロック）
      units: { default: "" },
    },
    content: "none" as const,
  },
  {
    // ほかのアプリへ貼る形（text/html・text/plain）。Markdown の書き出しと同じ文字（式と結果）をコードとして出す
    // （to-markdown.ts）。画面の部品（ボタン・入力欄の案内）は出さない。言語は text —— 付けないと、
    // 貼った先のコードブロックが既定の言語（JavaScript）の色分けになる
    toExternalHTML: (props) => <ExternalCode language="text" text={calcExportText(props.block.props)} />,
    render: (props) => {
      // 言語切替でラベルを引き直す（BlockNote の render は Context を辿れないため購読する）
      useLocaleSubscription();
      const source = String(props.block.props.source ?? "");
      const savedResults = String(props.block.props.results ?? "");
      const savedTargets = String((props.block.props as { targets?: string }).targets ?? "");
      const calcName = String((props.block.props as { name?: string }).name ?? "");
      const editable = (props.editor as any).isEditable !== false;
      const targets = useMemo(() => parseCalcTargets(savedTargets), [savedTargets]);
      const linked = (props.block.props as { scope?: string }).scope === CALC_SCOPE_NOTE;
      const headerUnits = (props.block.props as { units?: string }).units === CALC_UNITS_HEADER;
      // 共有フォルダの他人のノートの式は、開いただけでは動かさない（図ブロックと同じ扱い）
      const mayEvaluate = useContext(DiagramAutoLoadContext);
      // ふだんは結果だけ。まだ何も書いていないブロックは、式の欄から始める
      /** 表の見せ方の材料。null は評価待ち、"unavailable" は式と保存された値だけを見せる */
      const [view, setView] = useState<{ own: CalcView; whole: CalcView } | null | "unavailable">(
        () => (editable || mayEvaluate ? null : "unavailable"),
      );

      const [draft, setDraft] = useState(source);
      const [results, setResults] = useState<CalcLineResult[]>(() => parseCalcResults(savedResults));
      const [copiedLine, setCopiedLine] = useState<number | null>(null);
      // 表参照の入力補完（table[ / col( の途中で表名・列名の候補を出す）
      const [suggest, setSuggest] = useState<CalcSuggestion | null>(null);
      const [suggestIndex, setSuggestIndex] = useState(0);
      // 「?」で開く関数の一覧
      const [helpOpen, setHelpOpen] = useState(false);
      const helpBtnRef = useRef<HTMLButtonElement>(null);
      const helpBoxRef = useRef<HTMLDivElement>(null);
      // 定義の棚（よく使う定数・式を置いて、ほかのノートの計算へ写す）
      const shelf = useCalcDefinitions();
      const shelfAvailable = calcShelfAvailable();
      const [shelfOpen, setShelfOpen] = useState(false);
      const [shelfFailed, setShelfFailed] = useState(false);
      const [shelfMath, setShelfMath] = useState<FormulaMath | null>(null);
      const shelfBtnRef = useRef<HTMLButtonElement>(null);
      const shelfBoxRef = useRef<HTMLDivElement>(null);
      // 書き戻し先ピッカー（⇥ で開く。表 → 列の 2 段選択）
      const [picker, setPicker] = useState<{ varName: string; tableName: string | null } | null>(null);
      // ピッカーの起点（押した ⇥ ボタン）。答えは行ごとに出入りするので、押したときの要素を持つ
      const [pickerAnchor, setPickerAnchor] = useState<HTMLElement | null>(null);
      // 式の欄（CodeMirror）。カーソル位置の読み取りと、候補を選んだあとの差し替えに使う
      const editorHandle = useRef<CalcSourceEditorHandle | null>(null);
      // 評価の順序が入れ替わっても古い結果で上書きしないための世代カウンタ
      const evalGen = useRef(0);
      // 時間切れで止めた式（と表）。同じものは自動ではやり直さない
      const [stopped, setStopped] = useState(false);
      const [retry, setRetry] = useState(0);
      const stoppedKey = useRef<string | null>(null);
      const manualRun = useRef(false);
      // いまの results がどの入力のものか。入力が変わって評価に失敗したら、前の答えを残さない
      const resultsInputs = useRef<CalcInputs>(unseenCalcInputs(source));
      // 自分が最後に書いた（または受け取った）results。違えば外から届いたもの
      const seenResults = useRef(savedResults);
      // 開いたときの式と、それから式が一度も変わっていないか（データ表の到着を待つ判定に使う）
      const openedSource = useRef(source);
      const untouchedSinceOpen = useRef(true);
      // データ表の到着を待って評価を見送っているか。待っているあいだだけ、到着・失敗の知らせで評価をやり直す
      const waitingForTables = useRef(false);
      const [tableLoadTick, setTableLoadTick] = useState(0);
      useEffect(
        () =>
          subscribeDataTableData(() => {
            if (waitingForTables.current) setTableLoadTick((n) => n + 1);
          }),
        [],
      );

      // 外部（undo・別ペイン編集）で source が変わったら下書きも追従させる
      const lastCommitted = useRef(source);
      useEffect(() => {
        const sourceArrived = source !== lastCommitted.current;
        if (sourceArrived) {
          lastCommitted.current = source;
          setDraft(source);
        }
        // 式と答えが一緒に外から届いた（取り消し・同期）ときだけ、その答えをいまの式のものとして
        // 受け取り、評価に失敗しても空で上書きしない。
        // 答えだけが届いたときは画面にも基準にも入れない（表や式より古い答えかもしれない）。
        // 式だけのときは、前の答えは失敗時に消える
        if (savedResults !== seenResults.current) {
          seenResults.current = savedResults;
          if (sourceArrived) {
            resultsInputs.current = unseenCalcInputs(source);
            setResults(parseCalcResults(savedResults));
          }
        }
      }, [source, savedResults]);

      // 名前も同じパターン（IME 入力中に updateBlock しないよう blur/Enter で確定）
      const ime = useImeEnterGuard();
      const [nameDraft, setNameDraft] = useState(calcName);
      const lastCommittedName = useRef(calcName);
      useEffect(() => {
        if (calcName !== lastCommittedName.current) {
          lastCommittedName.current = calcName;
          setNameDraft(calcName);
        }
      }, [calcName]);
      const commitName = (value: string) => {
        const trimmed = value.trim();
        lastCommittedName.current = trimmed;
        setNameDraft(trimmed);
        (props.editor as any).updateBlock(props.block, { props: { name: trimmed } });
      };

      const commit = (
        nextSource: string,
        nextResults?: CalcLineResult[],
        nextTargets?: CalcTargets,
      ) => {
        lastCommitted.current = nextSource;
        if (nextResults) seenResults.current = JSON.stringify(nextResults);
        (props.editor as any).updateBlock(props.block, {
          props: {
            source: nextSource,
            ...(nextResults ? { results: JSON.stringify(nextResults) } : {}),
            ...(nextTargets !== undefined
              ? { targets: Object.keys(nextTargets).length > 0 ? JSON.stringify(nextTargets) : "" }
              : {}),
          },
        });
      };

      // 計算し直した結果だけを控える。入力から決まる値なので取り消しの 1 手にしない
      // （載せると、表の値を直したあとの ⌘Z が 1 回空振りする）
      const saveResults = (nextResults: CalcLineResult[]) => {
        const editor = props.editor as any;
        const save = () => commit(draft, nextResults);
        if (typeof editor.transact !== "function") return save();
        editor.transact((tr: Transaction) => {
          save();
          tr.setMeta("addToHistory", false);
        });
      };

      // 参照できる表（名前が付いているものだけ）。
      // ホストが編集のたびにストアへ置き直す列データを読む。ブロックの render に
      // 渡る editor.document は描画時点のスナップショットで古くなるため（実測）、
      // ストアが未配布の間（ノート読込直後）だけ document から読むフォールバックを使う
      const tableStore = useTableMetaStoreOptional();
      const tableIndex = useMemo(() => {
        if (!tableStore) return null;
        if (tableStore.tableColumns) return tableStore.tableColumns;
        const doc = (props.editor as any)?.document;
        if (!Array.isArray(doc)) return null;
        const displayNames = computeTableDisplayNames(doc, tableStore.getCaption);
        return buildTableIndex(collectTableColumns(doc, displayNames));
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, [tableStore?.tableColumns, tableStore?.metas]);
      // 行の名前（cell() 用）。列データと同じく、未配布の間だけ document から読む
      const rowNames = useMemo(() => {
        if (!tableStore) return null;
        if (tableStore.tableRowNames) return tableStore.tableRowNames;
        const doc = (props.editor as any)?.document;
        if (!Array.isArray(doc)) return null;
        return collectTableRowNames(doc, computeTableDisplayNames(doc, tableStore.getCaption));
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, [tableStore?.tableRowNames, tableStore?.metas]);
      // 表の中身が変わったかを見る署名（列名と値・行の名前だけ。位置や書式は無視する）
      const tableSignature = tableIndex ? JSON.stringify([tableIndex, rowNames]) : "";
      // 表の名前 → blockId の対応。書き戻しで飛ばす行（cell() の基準行）を決めるのに要るので、
      // 届いた・変わったときにも評価し直す（表の中身が同じでも）
      const tableIdsSignature = JSON.stringify(tableStore?.tableBlockIds ?? null);

      // この計算の流れ（読んだもの / 渡した先）。来歴の書き出しと同じ判定。
      // 文書全体を読むので、編集のたびではなく、自分の式・書き戻し先・ほかの計算・表の名前が
      // 変わったときだけ作り直す（チャートの系列を変えただけでは、次に作り直すまで古いまま）
      const lineageSource = String(props.block.props.source ?? "");
      const lineageTargets = String(props.block.props.targets ?? "");
      const lineage = useMemo(() => {
        const doc = (props.editor as any)?.document;
        if (!Array.isArray(doc) || lineageSource.trim() === "") return null;
        const names = computeTableDisplayNames(doc, tableStore?.getCaption ?? (() => ""));
        return calcLineageOf(doc, props.block.id, names, (props.editor as any).prosemirrorState?.doc);
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, [lineageSource, lineageTargets, tableStore?.calcSources, tableStore?.metas, tableStore?.tableBlockIds, props.block.id]);

      // 上の計算ブロックから借りる行。自分の式の前に置いて、まとめて評価する
      const borrowed = useMemo(() => {
        if (!linked) return [];
        const id = props.block.id;
        const doc = (props.editor as any)?.document;
        const above =
          (tableStore?.calcSources && sourcesAbove(tableStore.calcSources, id)) ??
          sourcesAbove(collectCalcSources(Array.isArray(doc) ? doc : []), id);
        return above ? borrowedLines(above, draft) : [];
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, [linked, draft, tableStore?.calcSources]);
      const borrowedSignature = JSON.stringify(borrowed);
      const fullSource = [...borrowed.map((b) => b.line), draft].join("\n");
      const anyHeaderUnits = headerUnits || borrowed.some((b) => b.headerUnits);
      /** 行ごとの、表の見出しの単位の使い方（別スレッドへ渡せる形）。上から借りた行は、元のブロックと同じ */
      const unitOptions = {
        unitsFirst: linked,
        headerUnitLines: anyHeaderUnits
          ? fullSource.split("\n").map((_, i) => (i < borrowed.length ? borrowed[i].headerUnits === true : headerUnits))
          : undefined,
      };

      // 上の計算が作っている名前（棚の候補から外す。同じ名前を写すと上の値を隠してしまう）
      const namesAbove = useMemo(() => {
        if (!linked) return new Set<string>();
        const doc = (props.editor as any)?.document;
        const above =
          (tableStore?.calcSources && sourcesAbove(tableStore.calcSources, props.block.id)) ??
          sourcesAbove(collectCalcSources(Array.isArray(doc) ? doc : []), props.block.id);
        return definedNames((above ?? []).map((s) => s.source).join("\n"));
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, [linked, tableStore?.calcSources, props.block.id]);

      const refreshSuggest = (value: string, caret: number) => {
        const base = computeCalcSuggestion(value, caret, tableIndex, rowNames);
        setSuggestIndex(0);
        // 表の名前・列の名前を選んでいる途中は、そのまま
        if (base && base.kind !== "function") return setSuggest(base);
        const taken = new Set([...definedNames(value), ...namesAbove]);
        const fromShelf = computeDefinitionSuggestion(value, caret, shelf, taken);
        if (!fromShelf) return setSuggest(base);
        // 棚の名前を先に並べる。打ちかけの範囲が同じときだけ、関数の候補も続けて並べる
        const functions = base && base.replaceFrom === fromShelf.replaceFrom ? base.items : [];
        setSuggest({
          kind: "function",
          style: "call",
          replaceFrom: fromShelf.replaceFrom,
          items: [...fromShelf.names, ...functions.filter((name) => !fromShelf.names.includes(name))],
          definitions: fromShelf.names,
        });
      };

      const applySuggestionAt = (item: string) => {
        if (!suggest) return;
        // 表名を確定した瞬間に、その表が無名（自動名）ならキャプションへ昇格して
        // 固定する。自動名は文書順で振り直されるため、参照がズレるのを防ぐ
        if (suggest.kind === "table" && tableStore) {
          const blockId = ownGet(tableStore.tableBlockIds, item);
          if (blockId && !tableStore.getCaption(blockId)) {
            tableStore.setCaption(blockId, item);
          }
        }
        const caret = editorHandle.current?.caret() ?? draft.length;
        // 棚の名前を選んだ: 名前を補い、定義の行を上へ写す
        const fromShelf = suggest.definitions?.includes(item) ? shelf.find((d) => d.name === item) : undefined;
        const r = fromShelf
          ? applyDefinitionSuggestion(draft, caret, suggest.replaceFrom, fromShelf)
          : applyCalcSuggestion(draft, caret, suggest, item);
        setDraft(r.text);
        commit(r.text);
        editorHandle.current?.replace(r.text, r.caret);
        editorHandle.current?.focus();
        // 表名の確定は列名の候補へそのまま繋がる
        refreshSuggest(r.text, r.caret);
      };

      // 一覧から選んだ関数を caret 位置へ入れる（col なら、そのまま表名の候補が開く）
      const insertFunctionFromHelp = (name: string) => {
        const caret = editorHandle.current?.caret() ?? draft.length;
        const r = insertCalcFunction(draft, caret, name);
        setDraft(r.text);
        commit(r.text);
        setHelpOpen(false);
        editorHandle.current?.replace(r.text, r.caret);
        editorHandle.current?.focus();
        refreshSuggest(r.text, r.caret);
      };
      /** 棚の定義を、カーソルのある行（空でなければその上）へ写す */
      const copyFromShelf = (def: CalcDefinition) => {
        const caret = editorHandle.current?.caret() ?? draft.length;
        const r = placeDefinition(draft, caret, def.source);
        setDraft(r.text);
        commit(r.text);
        setShelfOpen(false);
        editorHandle.current?.replace(r.text, r.caret);
        editorHandle.current?.focus();
        setSuggest(null);
      };
      const placeOnShelf = (def: CalcDefinitionDraft) => {
        void saveCalcDefinition(def).then((ok) => setShelfFailed(!ok));
      };
      const removeFromShelf = (name: string) => {
        void deleteCalcDefinition(name).then((ok) => setShelfFailed(!ok));
      };
      const shelfPlaceable = useMemo(() => (shelfOpen ? placeableLines(draft, shelf) : []), [shelfOpen, draft, shelf]);
      const shelfBlock = useMemo(() => (shelfOpen ? placeableBlock(calcName, draft, shelf) : null), [shelfOpen, calcName, draft, shelf]);
      /** 棚の一覧の数式の見た目。式を読めないものは null（元の文字で見せる） */
      const shelfTexOf = useCallback(
        (line: string) => {
          if (!shelfMath) return null;
          const first = formulaLines(shelfMath, line)[0];
          return first?.kind === "formula" ? first.tex : null;
        },
        [shelfMath],
      );
      useEffect(() => {
        if (!shelfOpen) return;
        setShelfFailed(false);
        let stale = false;
        void loadMathJs().then((math) => {
          if (!stale) setShelfMath(() => math as unknown as FormulaMath);
        });
        const onDown = (e: MouseEvent) => {
          const target = e.target as Node;
          if (shelfBtnRef.current?.contains(target) || shelfBoxRef.current?.contains(target)) return;
          setShelfOpen(false);
        };
        const onKey = (e: KeyboardEvent) => {
          if (e.key === "Escape") setShelfOpen(false);
        };
        document.addEventListener("mousedown", onDown, true);
        document.addEventListener("keydown", onKey, true);
        return () => {
          stale = true;
          document.removeEventListener("mousedown", onDown, true);
          document.removeEventListener("keydown", onKey, true);
        };
      }, [shelfOpen]);
      useEffect(() => {
        if (!helpOpen) return;
        const onDown = (e: MouseEvent) => {
          const target = e.target as Node;
          if (helpBtnRef.current?.contains(target) || helpBoxRef.current?.contains(target)) return;
          setHelpOpen(false);
        };
        const onKey = (e: KeyboardEvent) => {
          if (e.key === "Escape") setHelpOpen(false);
        };
        document.addEventListener("mousedown", onDown, true);
        document.addEventListener("keydown", onKey, true);
        return () => {
          document.removeEventListener("mousedown", onDown, true);
          document.removeEventListener("keydown", onKey, true);
        };
      }, [helpOpen]);

      // この式が読んでいる (表名, 列名)。読んでいる列へ書くと発振するので候補から外す
      // （上のブロックが読んでいる列も同じ。借りた値を通して回ってしまう）
      const readColumns = useMemo(() => extractReadColumns(fullSource), [fullSource]);
      // cell() で読んでいる 1 セル。ふつうの表へはその行を飛ばして書く
      const readCellsInDraft = useMemo(() => extractReadCells(fullSource), [fullSource]);
      const setTarget = (varName: string, target: { tableBlockId: string; column: string } | null) => {
        const next: CalcTargets = { ...targets };
        if (target) ownSet(next, varName, target);
        else delete next[varName];
        commit(draft, undefined, next);
        setPicker(null);
        setPickerAnchor(null);
      };
      // データ表へは既存の列に書けない（素材が正）ので、新しい列の名前を入れて足す。
      // 既定は変数名（`d = …` なら列「d」）
      const [newColumnName, setNewColumnName] = useState("");
      // ピッカーは body 直下へ出し、押した ⇥ の下（収まらなければ上）に画面へ収めて置く
      // （本文の枠の overflow で切れないように。位置は AnchoredPortal が実寸で決める）
      const sourceWrapRef = useRef<HTMLDivElement>(null);
      useEffect(() => {
        if (picker) setNewColumnName(picker.varName);
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, [picker?.varName]);
      // ピッカーは、外を押すか Esc で閉じる（起点の ⇥ は行から離れると消えるので、押し直して閉じられない）
      const pickerBoxRef = useRef<HTMLDivElement>(null);
      useEffect(() => {
        if (!picker) return;
        const close = () => {
          setPicker(null);
          setPickerAnchor(null);
        };
        const onDown = (e: MouseEvent) => {
          const target = e.target as Node;
          if (pickerBoxRef.current?.contains(target) || pickerAnchor?.contains(target)) return;
          close();
        };
        const onKey = (e: KeyboardEvent) => {
          if (e.key === "Escape") close();
        };
        document.addEventListener("mousedown", onDown, true);
        document.addEventListener("keydown", onKey, true);
        return () => {
          document.removeEventListener("mousedown", onDown, true);
          document.removeEventListener("keydown", onKey, true);
        };
      }, [picker, pickerAnchor]);
      const pickedBlockId = picker?.tableName ? ownGet(tableStore?.tableBlockIds, picker.tableName) : undefined;
      const pickedIsDataTable =
        !!pickedBlockId && !!tableStore?.dataTableBlockIds?.includes(pickedBlockId);
      const pickedColumns = picker?.tableName
        ? Object.keys(ownGet(tableStore?.tableColumns, picker.tableName) ?? {})
        : [];
      const newColumnTrimmed = newColumnName.trim();
      const canAddNewColumn =
        pickedIsDataTable && newColumnTrimmed !== "" && !pickedColumns.includes(newColumnTrimmed);
      const addNewColumn = () => {
        if (!picker || !pickedBlockId || !canAddNewColumn) return;
        setTarget(picker.varName, { tableBlockId: pickedBlockId, column: newColumnTrimmed });
      };
      // 表示用: blockId → 表示名（ストア配布の逆引き）
      const tableNameOfId = (blockId: string): string | undefined => {
        for (const [name, id] of Object.entries(tableStore?.tableBlockIds ?? {})) {
          if (id === blockId) return name;
        }
        return undefined;
      };

      /** 結果の表を、チャートの元データとして公開する。own が無ければ「計算していない」と伝える */
      const publishChart = (own: CalcView | null) => {
        let table: CalcChartTable | null | undefined;
        tableStore?.setCalcChart(props.block.id, {
          signature: JSON.stringify([own !== null, calcName, borrowedSignature, linked, headerUnits]) + fullSource + tableSignature,
          name: calcName,
          hasColumns: (own?.groups.length ?? 0) > 0,
          read: () => (table === undefined ? (table = own && calcChartTable(own, tableIndex, rowNames)) : table),
        });
      };
      const showView = (whole: CalcView | null) => {
        if (!whole || whole.failed) {
          publishChart(null);
          return setView("unavailable");
        }
        const from = borrowed.length;
        const own = from === 0 ? whole : sliceView(whole, from, whole.lines.length);
        publishChart(own);
        // 上から借りた値は、見出しではなく下の「この計算の流れ」に出す（来歴と同じ判定）
        setView({ whole, own });
      };
      /** 相手のブロック（借りた変数を作った計算・読んだ表・渡したチャートなど）へ移って、枠を少しのあいだ光らせる */
      const jumpTo = (blockId: string) => {
        const root = shellRef.current?.closest(".bn-editor") ?? document;
        const container = root.querySelector<HTMLElement>(`[data-id="${CSS.escape(blockId)}"]`);
        const el =
          container?.querySelector<HTMLElement>('[data-test="calc-block"]') ??
          container?.querySelector<HTMLElement>(".bn-block-content") ??
          container;
        // 欄に出して隠した表は、先に「表で開く」にする
        if (el) revealStepTable(el);
        el?.scrollIntoView({ behavior: "smooth", block: "center" });
        el?.animate?.([{ boxShadow: "0 0 0 2px var(--color-primary)" }, { boxShadow: "0 0 0 2px transparent" }], { duration: 1400 });
      };
      const shellRef = useRef<HTMLDivElement>(null);

      // 入力から少し置いて評価。結果はスナップショットとして props にも保存する
      useEffect(() => {
        if (!editable && !mayEvaluate) {
          publishChart(null);
          return;
        }
        if (draft !== openedSource.current || source !== openedSource.current) untouchedSinceOpen.current = false;
        const gen = ++evalGen.current;
        const inputs = readCalcInputs(draft, JSON.stringify([borrowedSignature, linked, headerUnits]), fullSource, tableIndex, rowNames);
        noteCalcInputs(resultsInputs.current, inputs);
        // 開いただけで、式が読むデータ表の中身がまだ届いていないうちは評価しない。評価すると
        //「表が見つかりません」を答えとして保存し、届いたあとにもう一度保存することになる。
        // 届くと tableSignature が変わって、ここへ戻ってくる。読み込みに失敗した表は待たない
        // （知らせで tableLoadTick が進み、ここへ戻って評価する）
        const tableIds = tableStore?.tableBlockIds ?? {};
        waitingForTables.current =
          editable &&
          shouldWaitForTables({
            // 上の計算やほかの表が変わったあとも待たない（前の入力の答えを見せ続けない）
            untouched: untouchedSinceOpen.current && !calcInputsChanged(resultsInputs.current, inputs),
            hasSavedResults: parseCalcResults(savedResults).length > 0,
            manualRun: manualRun.current,
            fullSource,
            pendingTables: pendingDataTableNames(tableStore?.tableBlockIds, tableStore?.dataTableBlockIds, tableIndex).filter(
              (name) => fullSource.includes(name) && dataTableLoadState((props.editor as any).getBlock(tableIds[name])) !== "failed",
            ),
          });
        if (waitingForTables.current) return;
        const key = JSON.stringify([fullSource, tableSignature, linked, unitOptions.headerUnitLines ?? null]);
        if (stoppedKey.current === key) return;
        stoppedKey.current = null;
        setStopped(false);
        // 式の評価は Worker で行う（eval-client.ts）。次の評価に移るときは、前のものを捨てる
        const abort = new AbortController();
        const run = { signal: abort.signal, manual: manualRun.current };
        const evaluateNow = async () => {
          if (!editable) {
            // 読むだけの画面では、計算し直した値が保存された値と同じときだけ表で見せる。
            // 違えば（表が届いていない・計算の作りが変わった）、記録した値のほうを見せる
            const whole = await evaluateCalcView(fullSource, tableIndex ?? undefined, rowNames ?? undefined, unitOptions, run);
            if (gen !== evalGen.current) return;
            manualRun.current = false;
            const own = whole.lines.slice(borrowed.length);
            const saved = parseCalcResults(savedResults);
            const same = own.length === saved.length && own.every((l, i) => l.kind === saved[i].kind && (l.kind !== "value" || l.text === saved[i].text));
            showView(same ? whole : null);
            return;
          }
          // 書き戻し先ごとに、飛ばす基準行を先に決める。cell() で書き戻し先と同じ列を
          // 読んでいる行は書かずに残し（上書きすると循環する）、計算値が表の値と合うかを確かめる
          const readCells = extractReadCells(fullSource);
          const plans = Object.entries(targets).map(([name, target]) => {
            const tableName = tableNameOfId(target.tableBlockId);
            // 表の名前がまだ引けない（ノートを開いた直後で、名前 → blockId の対応が
            // 配られる前）うちは、cell() でこの列を読んでいる書き戻しを宣言しない。
            // 飛ばす行が分からないまま書くと、基準の値を計算値で上書きしてしまう。
            // 対応が届くと tableIdsSignature が変わって評価し直される
            const unresolved = !tableName && readCells.some((c) => c.column === target.column);
            return { name, target, tableName, unresolved, skipRows: skipRowsFor(readCells, tableName, target.column) };
          });
          const references: CalcReferenceCheck[] = plans.flatMap((plan) =>
            plan.skipRows.map((row) => ({ name: plan.name, table: plan.tableName!, column: plan.target.column, row })),
          );
          // mathjs の識別子は ASCII 限定なので、表は文字列キーで引く形にする
          //   表["秤量表"]["質量"] / col("秤量表", "質量")
          const sourceLines = draft.split("\n");
          // 書き戻すのは、このブロックで代入した変数だけ（上から借りた同じ名前の値を書かない）
          const assigned = new Set(sourceLines.map(assignedVariableOf));
          const outcome = await evaluateCalcView(fullSource, tableIndex ?? undefined, rowNames ?? undefined, {
            ...unitOptions,
            ...(headerUnits
              ? { exportColumns: Object.fromEntries(plans.flatMap((p) => (p.tableName ? [[p.name, { table: p.tableName, column: p.target.column }]] : []))) }
              : {}),
            exportNames: Object.keys(targets).filter((n) => assigned.has(n)),
            references: references.filter((r) => assigned.has(r.name)),
          }, run);
          const { exports } = outcome;
          if (gen !== evalGen.current) return;
          manualRun.current = false;
          resultsInputs.current = inputs;
          showView(outcome);
          // 基準行の計算値が表の値と違えば、その変数を代入している行に注意を出す。
          // 基準行は書かないので、ずれは表には出ない — 式が基準を再現できていない兆し
          const evaluated = outcome.lines.slice(borrowed.length);
          for (const m of outcome.referenceMismatches) {
            let at = -1;
            sourceLines.forEach((line, i) => {
              if (assignedVariableOf(line) === m.name) at = i;
            });
            const line = evaluated[at];
            if (!line || line.kind !== "value" || line.warn) continue;
            evaluated[at] = {
              ...line,
              warn: t("calc.referenceMismatch", { row: m.row, computed: m.computed, cell: m.cell }),
            };
          }
          setResults(evaluated);
          // 書き戻し先が設定された変数の値をストアに宣言する。
          // 実際の書き込みはホスト（実エディタを持つ側）が差分だけ行う
          if (tableStore) {
            const requests: CalcWritebackRequest[] = [];
            for (const plan of plans) {
              const texts = ownGet(exports, plan.name)!;
              if (!texts || plan.unresolved) continue;
              requests.push({
                ...plan.target,
                texts,
                ...(calcName ? { calcName } : {}),
                ...(plan.skipRows.length > 0 ? { skipRows: plan.skipRows } : {}),
              });
            }
            tableStore.setCalcWriteback(props.block.id, requests.length > 0 ? requests : null);
          }
          // 評価中にさらに入力が進んでいたら、その評価に任せる
          if (draft === lastCommitted.current) {
            saveResults(evaluated);
          }
        };
        const timer = setTimeout(() => {
          evaluateNow().catch((e) => {
            if (abort.signal.aborted || gen !== evalGen.current) return;
            manualRun.current = false;
            if (e instanceof CalcStoppedError) {
              stoppedKey.current = key;
              setStopped(true);
            }
            // 時間切れでも Worker の失敗（オフラインなど）でも、式・上の計算・読んでいる表が
            // 変わったあとに前の答えを残さない。開いただけのときは、保存してある値（当時の記録）を消さない
            if (editable && calcInputsChanged(resultsInputs.current, inputs)) {
              resultsInputs.current = inputs;
              setResults([]);
              if (draft === lastCommitted.current) saveResults([]);
            }
            // 前に宣言した書き戻しは外す（古い値を表へ書き続けない）
            tableStore?.setCalcWriteback(props.block.id, null);
            showView(null);
          });
        }, 200);
        return () => {
          clearTimeout(timer);
          abort.abort();
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, [draft, editable, mayEvaluate, linked, headerUnits, borrowedSignature, tableSignature, tableIdsSignature, savedTargets, calcName, retry, tableLoadTick]);

      const retryEvaluation = () => {
        manualRun.current = true;
        stoppedKey.current = null;
        setStopped(false);
        setRetry((n) => n + 1);
      };

      // ブロックが消えたら宣言も消す（残ると表が同期され続ける）
      useEffect(() => {
        const blockId = props.block.id;
        return () => {
          tableStore?.setCalcWriteback(blockId, null);
          tableStore?.setCalcChart(blockId, null);
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, []);

      // 数式の見た目（式を読むときの姿）。評価できた式にだけ作る。式の文字は変えない
      const [formula, setFormula] = useState<FormulaLine[] | null>(null);
      // formula を作ったときの式の文字（式の欄が、行ごとに今の文字と照らす）
      const [formulaSource, setFormulaSource] = useState("");
      // このブロックの中で書いている間だけ、書くための道具（変数の共有）を出す
      const [writingNow, setWritingNow] = useState(false);
      // フォーカスを持っていた部品が消えると（送り先を選び終えたときなど）、離れた知らせが来ない。
      // ブロックの外を押したら、書き終えたものとして扱う
      // ブロックの中を押している最中か。中のボタンを押すと、離した直後（クリックが届く前）に
      // ノートのエディタがフォーカスを取る。
      // それを「書き終えた」と読むと、押したボタンが消えて押せない
      const pressingInside = useRef(false);
      useEffect(() => {
        if (!writingNow) return;
        let timer: ReturnType<typeof setTimeout> | undefined;
        // 印を下ろすのは、クリックが届いてから
        const onUp = () => {
          clearTimeout(timer);
          timer = setTimeout(() => {
            pressingInside.current = false;
          }, 0);
        };
        const onDown = (e: PointerEvent) => {
          const target = e.target as Element | null;
          clearTimeout(timer);
          pressingInside.current = shellRef.current?.contains(target) ?? false;
          if (pressingInside.current || target?.closest?.('[data-test="calc-help"], [data-test="calc-shelf"], [data-test="calc-suggest"], [data-test="calc-writeback-picker"]')) return;
          setWritingNow(false);
        };
        document.addEventListener("pointerdown", onDown, true);
        document.addEventListener("pointerup", onUp, true);
        document.addEventListener("pointercancel", onUp, true);
        return () => {
          clearTimeout(timer);
          pressingInside.current = false;
          document.removeEventListener("pointerdown", onDown, true);
          document.removeEventListener("pointerup", onUp, true);
          document.removeEventListener("pointercancel", onUp, true);
        };
      }, [writingNow]);
      // この計算が読む表が 1 つだけなら、その名前。式からは外して、先頭に 1 回だけ出す
      const [singleTable, setSingleTable] = useState<string | undefined>(undefined);
      const formulaReady = view !== null && view !== "unavailable";
      useEffect(() => {
        if (!formulaReady) return;
        let stale = false;
        void loadMathJs().then((math) => {
          if (stale) return;
          // とても行の多い計算は、数式の見た目を作らない（全部の行を描くと、開いただけで固まる）。
          // 作れなかったときも、前の式の見た目を残さない（古い式と新しい答えが並ぶ）
          try {
            if (draft.split("\n").length > FORMULA_LINES_MAX) throw new Error("too many lines");
            // 上から借りた名前は変数（単位と見分ける）
            const defined = borrowed.flatMap((b) => definedBy(b.line)?.name ?? []);
            const lines = formulaLines(math as unknown as FormulaMath, draft, { defined, unitsFirst: linked, hideSingleTable: true });
            const tables = tablesRead(math as unknown as FormulaMath, draft);
            setFormula(lines);
            setFormulaSource(draft);
            setSingleTable(tables.length === 1 ? tables[0] : undefined);
          } catch {
            setFormula(null);
            setSingleTable(undefined);
          }
        });
        return () => {
          stale = true;
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, [draft, borrowedSignature, linked, formulaReady]);
      // このブロックの式が、見出しに単位を書いた列を読んでいるか（読んでいるときだけ、使うかどうかを選べる）
      const [readsHeaderUnits, setReadsHeaderUnits] = useState(false);
      useEffect(() => {
        if (!writingNow) return;
        let stale = false;
        const reads = extractReadColumns(draft);
        for (const c of extractReadCells(draft)) reads.add(`${c.table} ${c.column}`);
        void loadMathJs().then((math) => {
          if (stale) return;
          setReadsHeaderUnits(
            Object.entries(tableIndex ?? {}).some(([table, columns]) =>
              [...headerUnitsOf(math, Object.keys(columns)).keys()].some((column) => !columns[column].unit && reads.has(`${table} ${column}`)),
            ),
          );
        });
        return () => {
          stale = true;
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, [draft, writingNow, tableSignature]);
      /** 式の欄がフォーカスを持っていれば、書いている間の道具を出す */
      const resumeWriting = (e: { target: EventTarget }) => {
        const source = sourceWrapRef.current;
        if (source?.contains(e.target as Node) && source.contains(document.activeElement)) setWritingNow(true);
      };
      /** 式の欄を開いて、押した行の終わりにカーソルを置く。null は末尾に新しい行を足す */
      const openAt = (line: number | null) => {
        // 開いた式の欄が描かれてから（隠れている間は focus が効かない）
        requestAnimationFrame(() => {
          let text = draft;
          let caret = draft.split("\n").slice(0, (line ?? 0) + 1).join("\n").length;
          if (line === null) {
            text = draft === "" || draft.endsWith("\n") ? draft : `${draft}\n`;
            caret = text.length;
            if (text !== draft) {
              setDraft(text);
              commit(text);
            }
          }
          editorHandle.current?.replace(text, caret);
          editorHandle.current?.focus();
        });
      };

      const copyResult = (index: number, text: string) => {
        void navigator.clipboard?.writeText(text);
        setCopiedLine(index);
        setTimeout(() => setCopiedLine((cur) => (cur === index ? null : cur)), 1200);
      };

      // 見えている数式を、数式ブロックとして写す（報告書のノートへ貼る用。計算とはつながらない）
      const [mathCopied, setMathCopied] = useState<{ skipped: number } | null>(null);
      const copyAsMath = async () => {
        const { latex, skipped } = mathLatexOf(formula ?? []);
        if (latex.length === 0) return;
        let internal: string | null = null;
        try {
          internal = (props.editor as any).blocksToFullHTML(mathBlocksOf(latex));
        } catch {
          internal = null;
        }
        if (!(await writeMathClipboard({ internal, html: mathHtml(latex), plain: mathPlainText(latex) }))) return;
        setMathCopied({ skipped });
        setTimeout(() => setMathCopied(null), skipped > 0 ? 4000 : 1200);
      };

      const lines = draft.split("\n");
      const empty = draft.trim() === "";

      // 行ごとの、答えの横に添えるもの（表へ送るボタン）
      const lineExtras = useMemo<CalcLineExtra[]>(
        () =>
          lines.map((line, i) => {
            const varName = assignedVariableOf(line);
            const target = varName ? ownGet(targets, varName)! : undefined;
            return {
              canWriteback: results[i]?.kind === "value",
              varName,
              literal: ((f) => f?.kind === "formula" && (f.literal || f.isFunction))(formula?.[i]),
              targetLabel: target ? `${tableNameOfId(target.tableBlockId) ?? "?"}.${target.column}` : undefined,
            };
          }),
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [draft, results, targets, tableStore?.tableBlockIds, formula],
      );
      // ピッカーを開いている変数の行
      const pickerLine = picker ? lines.findIndex((line) => assignedVariableOf(line) === picker.varName) : -1;

      /** 候補が開いているときのキー。候補を操作したら true（式の欄には渡さない） */
      const onSuggestKey = (key: string): boolean => {
        if (!suggest || suggest.items.length === 0) return false;
        // 見えている候補の中だけで回す（items が最大数より多いと印が画面の外へ消える）
        const shown = Math.min(suggest.items.length, SUGGEST_MAX);
        if (key === "ArrowDown") {
          setSuggestIndex((i) => (i + 1) % shown);
          return true;
        }
        if (key === "ArrowUp") {
          setSuggestIndex((i) => (i - 1 + shown) % shown);
          return true;
        }
        if (key === "Enter" && suggest.kind === "function") {
          // 関数名の候補は変数名の打ちかけにも出るので、Enter は改行のまま通す
          setSuggest(null);
          return false;
        }
        if (key === "Enter" || key === "Tab") {
          applySuggestionAt(suggest.items[suggestIndex] ?? suggest.items[0]);
          return true;
        }
        if (key === "Escape") {
          setSuggest(null);
          return true;
        }
        return false;
      };

      /** ⇥ を押した: 送り先ピッカーを開く。変数の無い式は、名前を付けてから開く */
      const onWriteback = (i: number, button: HTMLElement) => {
        const varName = assignedVariableOf(lines[i] ?? "");
        setPickerAnchor(button);
        if (varName) {
          setPicker((cur) => (cur?.varName === varName ? null : { varName, tableName: null }));
          return;
        }
        // 書き戻し先は変数名で紐付けるので、押した瞬間に名付けて（v1 = 式）からピッカーを開く。
        // 名前は後から書き換えられる
        const name = autoVariableName(draft);
        const next = lines.map((l, j) => (j === i ? `${name} = ${l.trim()}` : l)).join("\n");
        setDraft(next);
        commit(next);
        setPicker({ varName: name, tableName: null });
      };
      // 式の欄はいつも出す。カーソルの無い行は数式で見せるので、開く・閉じるの区別は無い。
      // 表で見せられないとき（保存された値と合わない閲覧・評価しない閲覧）は、式の文字のまま見せる
      const preview = useMemo(
        () => (formula !== null && formulaReady ? { lines: formula, source: formulaSource } : null),
        [formula, formulaSource, formulaReady],
      );
      // 式の左端にそろえる部品へ渡す、呼び名の列の幅（下げ方と、狭いときの扱いは app.css）
      const labelIndent = { "--calc-label-w": `${preview ? labelColumnWidth(preview.lines) : 0}px` } as React.CSSProperties;
      // 写せるのは、画面の数式が今の式と合っているとき（打った直後の古い数式は写さない）
      const canCopyMath = preview !== null && preview.source === draft && preview.lines.some((l) => l.kind === "formula");

      return (
        <div
          ref={shellRef}
          data-test="calc-block"
          contentEditable={false}
          style={styles.shell}
          onFocusCapture={(e) => {
            // 「式を書き足す」は書いていない間だけ出る。このボタンに触れただけで書き始めたことにすると、
            // 押している途中でボタンが消える
            if ((e.target as Element).closest('[data-test="calc-add-line"]')) return;
            setWritingNow(true);
          }}
          // ノートの余白を押すと、フォーカスは式の欄に残ったまま書き終えた扱いになる。
          // 戻ってきてもフォーカスの知らせは出ないので、押したとき・打ったときにも見る
          // （押した数式は式の文字に描き直されるので、click は来ない。離したときを見る）
          onMouseUpCapture={resumeWriting}
          onKeyDownCapture={resumeWriting}
          onBlurCapture={(e) => {
            if (!pressingInside.current && !e.currentTarget.contains(e.relatedTarget as Node | null)) setWritingNow(false);
          }}
        >
          <div style={styles.header}>
            <span style={styles.headerTitle}>
              <Calculator size={14} strokeWidth={2} />
              {editable ? (
                <input
                  value={nameDraft}
                  placeholder={t("calc.label")}
                  data-tooltip={t("calc.nameHint")}
                  onChange={(e) => setNameDraft(e.target.value)}
                  onBlur={() => commitName(nameDraft)}
                  {...ime.compositionHandlers}
                  onKeyDown={(e) => {
                    e.stopPropagation();
                    if (e.key === "Enter" && !ime.isImeKey(e)) {
                      (e.target as HTMLInputElement).blur();
                    }
                  }}
                  style={styles.nameInput}
                />
              ) : (
                calcName || t("calc.label")
              )}
            </span>
            {editable && (writingNow || helpOpen || empty) && (
              <button
                ref={helpBtnRef}
                type="button"
                data-test="calc-help-btn"
                aria-label={t("calc.fnHelp")}
                aria-expanded={helpOpen}
                data-tooltip={helpOpen ? undefined : t("calc.fnHelp")}
                onClick={() => {
                  setShelfOpen(false);
                  setHelpOpen((v) => !v);
                }}
                style={{ ...styles.helpBtn, ...(helpOpen ? styles.helpBtnActive : {}) }}
              >
                <HelpCircle size={14} strokeWidth={2} />
              </button>
            )}
            {editable && shelfAvailable && (writingNow || shelfOpen || empty) && (
              <button
                ref={shelfBtnRef}
                type="button"
                data-calc-ui
                data-test="calc-shelf-btn"
                aria-label={t("calc.shelf.title")}
                aria-expanded={shelfOpen}
                data-tooltip={shelfOpen ? undefined : t("calc.shelf.hint")}
                onClick={() => {
                  setHelpOpen(false);
                  setShelfOpen((v) => !v);
                }}
                style={{ ...styles.helpBtn, ...(shelfOpen ? styles.helpBtnActive : {}) }}
              >
                <Library size={14} strokeWidth={2} />
              </button>
            )}
            {shelfOpen && (
              <AnchoredPortal
                anchor={shelfBtnRef.current}
                placement="bottom-end"
                containerRef={shelfBoxRef}
                // 名前の列と式の列が並ぶので、「?」の一覧より広く取る
                style={{ ...styles.helpBox, width: 470 }}
                data-test="calc-shelf"
              >
                <CalcShelfPanel
                  definitions={shelf}
                  block={shelfBlock}
                  placeable={shelfPlaceable}
                  texOf={shelfTexOf}
                  failed={shelfFailed}
                  onCopy={copyFromShelf}
                  onPlace={placeOnShelf}
                  onDelete={removeFromShelf}
                />
              </AnchoredPortal>
            )}
            {helpOpen && (
              <AnchoredPortal
                anchor={helpBtnRef.current}
                placement="bottom-end"
                containerRef={helpBoxRef}
                style={styles.helpBox}
                data-test="calc-help"
              >
                <div style={styles.helpScroll}>
                  <div style={styles.helpGroup}>
                    <div style={styles.helpGroupLabel}>{t("calc.view.guide")}</div>
                    {(["value", "column", "fit"] as const).map((kind) => (
                      <div key={kind} style={{ ...styles.helpRow, ...styles.helpRowStatic }}>
                        <span style={{ fontSize: 12 }}>{t(`calc.view.guide.${kind}`)}</span>
                        <span style={styles.helpDesc}>{t(`calc.view.guide.${kind}.desc`)}</span>
                      </div>
                    ))}
                  </div>
                  {CALC_FUNCTION_GROUPS.map((group) => (
                    <div key={group} style={styles.helpGroup}>
                      <div style={styles.helpGroupLabel}>{t(`calc.fnGroup.${group}`)}</div>
                      {CALC_FUNCTIONS.filter((f) => f.group === group).map((f) =>
                        f.kind === "function" ? (
                          <button
                            key={f.name}
                            type="button"
                            onClick={() => insertFunctionFromHelp(f.name)}
                            style={styles.helpRow}
                          >
                            <span style={styles.helpSig}>{t(calcFunctionSigKey(f.name))}</span>
                            <span style={styles.helpDesc}>{t(calcFunctionDescKey(f.name))}</span>
                          </button>
                        ) : (
                          <div key={f.name} style={{ ...styles.helpRow, ...styles.helpRowStatic }}>
                            <span style={styles.helpSig}>{t(calcFunctionSigKey(f.name))}</span>
                            <span style={styles.helpDesc}>{t(calcFunctionDescKey(f.name))}</span>
                          </div>
                        ),
                      )}
                    </div>
                  ))}
                </div>
                <div style={styles.helpFooter}>
                  <span>{t("calc.fnHelpNote")}</span>
                  <button
                    type="button"
                    onClick={() => void openExternalUrl(calcManualUrl())}
                    style={styles.helpManual}
                  >
                    {t("calc.fnHelpManual")}
                    <ExternalLink size={11} strokeWidth={2} />
                  </button>
                </div>
              </AnchoredPortal>
            )}
            {canCopyMath && (
              // いつも右端に置く。押したときに書くための道具（「?」）が出ると、離す前にボタンが動いて
              // 押せないので、フォーカスは移さない
              <button
                type="button"
                data-calc-ui
                data-test="calc-copy-math-btn"
                aria-label={t("calc.copyMath")}
                data-tooltip={
                  !mathCopied
                    ? t("calc.copyMath")
                    : mathCopied.skipped > 0
                      ? t("calc.copyMathSkipped", { n: String(mathCopied.skipped) })
                      : t("calc.copied")
                }
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => void copyAsMath()}
                style={styles.helpBtn}
              >
                {mathCopied ? <Check size={14} strokeWidth={2} /> : <Sigma size={14} strokeWidth={2} />}
              </button>
            )}
          </div>
          {singleTable !== undefined && (
            <div data-calc-ui data-calc-indent data-calc-table-note style={{ ...labelIndent, fontSize: 12, color: "var(--color-muted-foreground)" }}>
              {t("calc.formula.fromTable", { name: singleTable })}
            </div>
          )}
          <div data-calc-formulas style={styles.body}>
            {/* 式の欄。答えは行ごとに、触れた行・書いている行・エラーと注意のある行にだけ出る（source-editor.tsx） */}
            <div ref={sourceWrapRef} style={styles.sourceWrap}>
              <CalcSourceEditor
                handleRef={editorHandle}
                value={draft}
                editable={editable}
                placeholder={t("calc.placeholder")}
                results={results}
                extras={lineExtras}
                showAllAnswers={view === "unavailable"}
                preview={preview}
                copiedLine={copiedLine}
                pickerLine={pickerLine}
                onChange={(text, caret) => {
                  setDraft(text);
                  // 入力のたびに永続化する（保存漏れを作らない）。結果は評価後に追記
                  commit(text);
                  refreshSuggest(text, caret);
                }}
                // 補完が開いている間は ↑↓ / Enter / Tab / Esc を候補操作に使う
                onKey={onSuggestKey}
                onBlur={() => setSuggest(null)}
                onCopy={(i) => copyResult(i, results[i]?.text ?? "")}
                onWriteback={onWriteback}
              />
                {suggest && suggest.items.length > 0 && (
                  <AnchoredPortal
                    anchor={sourceWrapRef.current}
                    style={{
                      ...styles.suggestBox,
                      // 折り返しの幅は今までどおりソース列の幅まで
                      maxWidth: sourceWrapRef.current?.getBoundingClientRect().width,
                    }}
                    data-test="calc-suggest"
                  >
                    {suggest.kind === "function" ? (
                      <>
                        {suggest.items.slice(0, SUGGEST_MAX).map((item, i) => (
                          <button
                            key={item}
                            type="button"
                            onMouseDown={(e) => e.preventDefault()}
                            onMouseEnter={() => setSuggestIndex(i)}
                            onClick={() => applySuggestionAt(item)}
                            style={{
                              ...styles.suggestItem,
                              ...styles.suggestFnItem,
                              ...(i === suggestIndex ? styles.suggestItemActive : {}),
                            }}
                          >
                            {suggest.definitions?.includes(item) ? (
                              // 棚の定義: 式そのものと、説明（無ければ「定義の棚」）
                              <>
                                <span>{(shelf.find((d) => d.name === item)?.source ?? item).split("#")[0].trim()}</span>
                                <span style={styles.helpDesc}>
                                  {definitionLabel({ kind: "line", source: shelf.find((d) => d.name === item)?.source ?? "" }) || t("calc.shelf.title")}
                                </span>
                              </>
                            ) : (
                              <>
                                <span>{t(calcFunctionSigKey(item))}</span>
                                <span style={styles.helpDesc}>{t(calcFunctionDescKey(item))}</span>
                              </>
                            )}
                          </button>
                        ))}
                        <div style={styles.suggestHint}>
                          {t(suggest.definitions?.includes(suggest.items[suggestIndex] ?? "") ? "calc.shelf.tabHint" : "calc.fnTabHint")}
                        </div>
                      </>
                    ) : (
                      // 表名・列名も関数と同じ縦のリストにする。横並びのチップだと
                      // ← → で選ぶものに見え、↑↓ で動く印にも気づけない（実際にそう言われた）
                      <>
                        {suggest.items.slice(0, SUGGEST_MAX).map((item, i) => (
                          <button
                            key={item}
                            type="button"
                            // クリックで textarea の blur（= 候補が閉じる）を起こさない
                            onMouseDown={(e) => e.preventDefault()}
                            onMouseEnter={() => setSuggestIndex(i)}
                            onClick={() => applySuggestionAt(item)}
                            style={{
                              ...styles.suggestItem,
                              ...styles.suggestNameItem,
                              ...(i === suggestIndex ? styles.suggestItemActive : {}),
                            }}
                          >
                            {item}
                          </button>
                        ))}
                        <div style={styles.suggestHint}>{t("calc.suggestKeysHint")}</div>
                      </>
                    )}
                  </AnchoredPortal>
                )}
            </div>
              {picker && (
                <AnchoredPortal
                  anchor={pickerAnchor?.isConnected ? pickerAnchor : sourceWrapRef.current}
                  placement="bottom-end"
                  containerRef={pickerBoxRef}
                  style={styles.writebackBox}
                  data-test="calc-writeback-picker"
                >
                  {/* 左パネル: 表の一覧。選ぶと右に列のパネルが展開する
                      （step の前手順ピッカーと同じカスケードの流儀） */}
                  <div style={styles.writebackPanel}>
                    <div style={styles.writebackLabel}>
                      {`${picker.varName} → ${t("calc.writebackPickTable")}`}
                    </div>
                    {Object.keys(tableStore?.tableColumns ?? {}).map((name) => {
                      const isOpen = picker.tableName === name;
                      const current = ownGet(targets, picker.varName)!;
                      const isTargetTable =
                        !!current && ownGet(tableStore?.tableBlockIds, name) === current.tableBlockId;
                      return (
                        <button
                          key={name}
                          type="button"
                          aria-expanded={isOpen}
                          style={{
                            ...styles.writebackItem,
                            ...(isOpen ? styles.writebackItemOpen : {}),
                          }}
                          onClick={() => {
                            // 書き戻し先に選ばれた表も名前を固定する（表示の一貫性）
                            const blockId = ownGet(tableStore?.tableBlockIds, name);
                            if (blockId && tableStore && !tableStore.getCaption(blockId)) {
                              tableStore.setCaption(blockId, name);
                            }
                            setPicker({ ...picker, tableName: isOpen ? null : name });
                          }}
                        >
                          <span style={styles.writebackItemLabel}>{name}</span>
                          <span style={styles.writebackItemIcons}>
                            {isTargetTable && <Check size={12} strokeWidth={2.4} />}
                            <ChevronRight size={12} strokeWidth={2.2} />
                          </span>
                        </button>
                      );
                    })}
                    {ownGet(targets, picker.varName) && (
                      <button
                        type="button"
                        style={{ ...styles.writebackItem, ...styles.writebackClear }}
                        onClick={() => setTarget(picker.varName, null)}
                      >
                        {t("calc.writebackClear")}
                      </button>
                    )}
                  </div>
                  {picker.tableName !== null && (
                    <div style={{ ...styles.writebackPanel, ...styles.writebackPanelNext }}>
                      <div style={styles.writebackLabel}>{t("calc.writebackPickColumn")}</div>
                      {Object.keys(ownGet(tableStore?.tableColumns, picker.tableName) ?? {}).map((column) => {
                        // cell() で 1 セルだけ読んでいる列は、ふつうの表なら書ける（その行を飛ばす）。
                        // データ表の計算列は行を飛ばせない（linked.ts が全行を作る）ので読み先として扱う
                        const reads =
                          readColumns.has(`${picker.tableName} ${column}`) ||
                          (pickedIsDataTable &&
                            readCellsInDraft.some((c) => c.table === picker.tableName && c.column === column));
                        const blockId = ownGet(tableStore?.tableBlockIds, picker.tableName ?? "");
                        const current = ownGet(targets, picker.varName)!;
                        const isCurrent =
                          !!current && current.tableBlockId === blockId && current.column === column;
                        // データ表の既存列は書き換えられない（自分が足した列だけは選び直せる）
                        const locked = pickedIsDataTable && !isCurrent;
                        return (
                          <button
                            key={column}
                            type="button"
                            disabled={reads || !blockId || locked}
                            data-tooltip={
                              reads
                                ? t("calc.writebackReadColumn")
                                : locked
                                  ? t("calc.writebackDataTableColumn")
                                  : undefined
                            }
                            style={{
                              ...styles.writebackItem,
                              ...(reads || !blockId || locked ? styles.writebackDisabled : {}),
                            }}
                            onClick={() =>
                              blockId && setTarget(picker.varName, { tableBlockId: blockId, column })
                            }
                          >
                            <span style={styles.writebackItemLabel}>{column}</span>
                            {isCurrent && <Check size={12} strokeWidth={2.4} />}
                          </button>
                        );
                      })}
                      {pickedIsDataTable && (
                        <div style={styles.writebackNewColumn}>
                          <input
                            value={newColumnName}
                            placeholder={t("calc.writebackNewColumn")}
                            aria-label={t("calc.writebackNewColumn")}
                            onChange={(e) => setNewColumnName(e.target.value)}
                            {...ime.compositionHandlers}
                            onKeyDown={(e) => {
                              e.stopPropagation();
                              if (e.key === "Enter" && !ime.isImeKey(e)) {
                                addNewColumn();
                              }
                            }}
                            style={styles.writebackNewColumnInput}
                          />
                          <button
                            type="button"
                            disabled={!canAddNewColumn}
                            onClick={addNewColumn}
                            style={{
                              ...styles.writebackItem,
                              ...(canAddNewColumn ? {} : styles.writebackDisabled),
                            }}
                          >
                            {t("calc.writebackAddColumn")}
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                </AnchoredPortal>
              )}
          </div>
          {stopped && !empty && (
            <div data-calc-ui data-test="calc-stopped" role="alert" style={styles.stopped}>
              <span>{t("calc.stopped")}</span>
              <button type="button" data-test="calc-retry" onClick={retryEvaluation} style={styles.editBtn}>
                {t("calc.stopped.retry")}
              </button>
            </div>
          )}
          {editable && !empty && !writingNow && (
            <button
              type="button"
              data-calc-ui
              data-calc-indent
              data-test="calc-add-line"
              onClick={() => openAt(null)}
              style={{ alignSelf: "flex-start", ...labelIndent, padding: 0, border: "none", background: "none", fontSize: 13, color: "var(--color-primary)", cursor: "pointer" }}
            >
              {t("calc.formula.add")}
            </button>
          )}
          {editable && (writingNow || empty) && (
            <label data-calc-ui style={styles.share} data-tooltip={t("calc.view.shareHint")}>
              <input
                type="checkbox"
                data-test="calc-share"
                checked={linked}
                onChange={(e) => (props.editor as any).updateBlock(props.block, { props: { scope: e.target.checked ? CALC_SCOPE_NOTE : "" } })}
              />
              {t("calc.view.share")}
            </label>
          )}
          {editable && writingNow && readsHeaderUnits && (
            <label data-calc-ui style={styles.share} data-tooltip={t("calc.view.headerUnitsHint")}>
              <input
                type="checkbox"
                data-test="calc-header-units"
                checked={headerUnits}
                onChange={(e) => (props.editor as any).updateBlock(props.block, { props: { units: e.target.checked ? CALC_UNITS_HEADER : "" } })}
              />
              {t("calc.view.headerUnits")}
            </label>
          )}
          {/* 印刷・PDF 用の式の一覧。式の欄（CodeMirror）は画面に見えている行しか DOM に持たないので、
              紙にはこちらを刷る（print-note.ts が式の欄と入れ替える）。画面には出さない */}
          {!empty && preview && (
            <div data-calc-print style={{ display: "none" }}>
              <CalcFormulaView lines={preview.lines} results={results} columnAnswers={false} tableName={singleTable} />
            </div>
          )}
          {/* 1 つの値は、開いていても閉じていても式の右に出す。下に並べるのは列と近似だけ */}
          {!empty && view && view !== "unavailable" && !(view.own.groups.length === 0 && view.own.fits.length === 0) && (
            <CalcTableView view={{ ...view.own, scalars: [] }} whole={view.whole} autoSelect={false} />
          )}
          {!empty && lineage && <CalcLineageRow lineage={lineage} onJump={jumpTo} />}
          {empty && !editable && (
            <div style={styles.emptyNote}>{t("calc.placeholder")}</div>
          )}
        </div>
      );
    },
  },
);

const mono = "ui-monospace, SFMono-Regular, Menlo, monospace";
/** 候補ボックスに並べる最大数（↑↓ の折り返しもこの数で回す） */
const SUGGEST_MAX = 8;

const styles: Record<string, React.CSSProperties> = {
  shell: {
    display: "flex",
    flexDirection: "column",
    gap: 6,
    width: "100%",
    padding: "10px 12px",
    borderRadius: 8,
    // 塗りの強いカードにすると本文の中で浮いてノート感が薄れる。枠だけにして、
    // 入力欄と結果欄の白が本文の紙色から浮く程度に留める
    background: "transparent",
    border: "1px solid var(--color-border-subtle)",
  },
  header: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
    fontSize: 12,
    color: "var(--color-muted-foreground)",
  },
  editBtn: {
    flexShrink: 0,
    padding: "2px 10px",
    border: "1px solid var(--color-border)",
    borderRadius: 6,
    background: "var(--color-card)",
    color: "var(--color-foreground)",
    fontSize: 12,
    cursor: "pointer",
  },
  share: { display: "inline-flex", alignItems: "center", gap: 6, alignSelf: "flex-start", fontSize: 12, color: "var(--color-muted-foreground)" },
  headerTitle: {
    display: "inline-flex",
    alignItems: "center",
    gap: 6,
    minWidth: 0,
    flex: 1,
  },
  nameInput: {
    flex: 1,
    minWidth: 0,
    maxWidth: 240,
    border: "none",
    outline: "none",
    background: "transparent",
    color: "var(--color-muted-foreground)",
    fontSize: 12,
    padding: 0,
  },
  body: {
    // 式と結果を 1 つの白い枠にまとめ、間は細い仕切りだけにする（枠の入れ子にしない）
    // 式の欄は枠で囲まない（読むときは数式の一覧で、書いている行だけが式の文字になる）
    display: "flex",
    alignItems: "stretch",
  },
  sourceWrap: {
    flex: 1,
    minWidth: 0,
    position: "relative",
    display: "flex",
  },
  writebackBox: {
    // 位置は AnchoredPortal（position:fixed・画面に収める）が決める
    display: "flex",
    alignItems: "stretch",
    maxWidth: 420,
    padding: 4,
    borderRadius: 6,
    background: "var(--color-card)",
    border: "1px solid var(--color-border)",
    boxShadow: "0 4px 12px rgba(0, 0, 0, 0.08)",
  },
  writebackLabel: {
    fontSize: 11,
    color: "var(--color-muted-foreground)",
    padding: "0 4px 4px",
    whiteSpace: "nowrap",
    overflow: "hidden",
    textOverflow: "ellipsis",
  },
  writebackPanel: {
    display: "flex",
    flexDirection: "column",
    gap: 2,
    padding: 2,
    minWidth: 130,
  },
  writebackPanelNext: {
    borderLeft: "1px solid var(--color-border)",
  },
  writebackItem: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
    width: "100%",
    border: "none",
    borderRadius: 4,
    padding: "4px 8px",
    background: "transparent",
    color: "var(--color-foreground)",
    fontFamily: mono,
    fontSize: 12,
    cursor: "pointer",
    whiteSpace: "nowrap",
    textAlign: "left",
  },
  writebackItemOpen: {
    background: "var(--color-muted)",
    color: "var(--color-primary)",
  },
  writebackItemLabel: {
    overflow: "hidden",
    textOverflow: "ellipsis",
    maxWidth: 180,
  },
  writebackItemIcons: {
    display: "inline-flex",
    alignItems: "center",
    gap: 2,
    color: "var(--color-text-tertiary)",
  },
  writebackClear: {
    color: "var(--color-error)",
  },
  writebackNewColumn: {
    display: "flex",
    alignItems: "center",
    gap: 6,
    marginTop: 4,
    alignSelf: "stretch",
  },
  writebackNewColumnInput: {
    flex: 1,
    // 列パネルは中身に合わせて縮むので、入力欄には最低幅を持たせる（無いと数 px に潰れる）
    minWidth: 140,
    fontSize: 12,
    padding: "3px 8px",
    borderRadius: 6,
    border: "1px solid var(--color-border-subtle)",
    background: "var(--color-surface)",
    color: "var(--color-foreground)",
    outline: "none",
  },
  writebackDisabled: {
    opacity: 0.4,
    cursor: "not-allowed",
  },
  stopped: { display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8, fontSize: 12, color: "var(--color-warning)" },
  emptyNote: {
    fontSize: 12,
    color: "var(--color-text-tertiary)",
  },
  suggestBox: {
    // 位置は AnchoredPortal（position:fixed・画面に収める）が決める。
    // 候補は種類を問わず縦に並べる（↑↓ で選ぶものだと分かる形）
    display: "flex",
    flexDirection: "column",
    alignItems: "stretch",
    gap: 2,
    maxWidth: "100%",
    padding: 4,
    borderRadius: 6,
    background: "var(--color-card)",
    border: "1px solid var(--color-border)",
    boxShadow: "0 4px 12px rgba(0, 0, 0, 0.08)",
  },
  suggestItem: {
    border: "none",
    borderRadius: 4,
    padding: "3px 8px",
    background: "transparent",
    color: "var(--color-foreground)",
    fontFamily: mono,
    fontSize: 12,
    cursor: "pointer",
    whiteSpace: "nowrap",
  },
  suggestItemActive: {
    background: "var(--color-muted)",
    color: "var(--color-primary)",
  },
  suggestNameItem: {
    textAlign: "left",
  },
  suggestFnItem: {
    display: "flex",
    alignItems: "baseline",
    justifyContent: "space-between",
    gap: 16,
    textAlign: "left",
  },
  suggestHint: {
    padding: "2px 8px 0",
    fontSize: 11,
    color: "var(--color-text-tertiary)",
    textAlign: "right",
  },
  helpBtn: {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    width: 22,
    height: 22,
    padding: 0,
    border: "none",
    borderRadius: 4,
    background: "transparent",
    color: "var(--color-text-tertiary)",
    cursor: "pointer",
    flexShrink: 0,
  },
  helpBtnActive: {
    color: "var(--color-primary)",
    background: "var(--color-muted)",
  },
  helpBox: {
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
  helpScroll: {
    overflowY: "auto",
    padding: 4,
  },
  helpGroup: {
    display: "flex",
    flexDirection: "column",
    padding: "4px 0",
  },
  helpGroupLabel: {
    padding: "2px 8px 4px",
    fontSize: 11,
    color: "var(--color-muted-foreground)",
  },
  helpRow: {
    display: "flex",
    alignItems: "baseline",
    justifyContent: "space-between",
    gap: 16,
    width: "100%",
    border: "none",
    borderRadius: 4,
    padding: "3px 8px",
    background: "transparent",
    color: "var(--color-foreground)",
    cursor: "pointer",
    textAlign: "left",
  },
  helpRowStatic: {
    cursor: "default",
  },
  helpSig: {
    fontFamily: mono,
    fontSize: 12,
    whiteSpace: "nowrap",
  },
  helpDesc: {
    fontSize: 11,
    color: "var(--color-muted-foreground)",
    textAlign: "right",
  },
  helpFooter: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
    padding: "6px 12px",
    borderTop: "1px solid var(--color-border-subtle)",
    fontSize: 11,
    color: "var(--color-text-tertiary)",
  },
  helpManual: {
    display: "inline-flex",
    alignItems: "center",
    gap: 4,
    border: "none",
    padding: 0,
    background: "transparent",
    color: "var(--color-primary)",
    fontSize: 11,
    cursor: "pointer",
    whiteSpace: "nowrap",
  },
};
