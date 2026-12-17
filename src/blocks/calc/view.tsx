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
// - ふだんは結果だけを表で見せ（calc-table-view.tsx）、「編集」で式と行ごとの値を開く。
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
// - 配色は design.md のトークン（--color-*）のみを使う

import { createReactBlockSpec } from "@blocknote/react";
import { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, ArrowRightToLine, Calculator, Check, ChevronRight, ExternalLink, HelpCircle, Table2 } from "lucide-react";
import { AnchoredPortal } from "../../ui/anchored-portal";
import { buildCalcView, borrowedItems, sliceView, type CalcView, type CalcViewGroup } from "./table-view";
import { CalcTableView, prettyUnit } from "./calc-table-view";
import { extractedTableOf, extractSourceOf, isExtractTarget, planExtraction, readColumnTexts } from "./extract";
import { toTableBlock } from "../../features/data-import/to-table-block";
import { DOC_TABLE_HARD_MAX_ROWS } from "../../features/data-import/target";
import { borrowedLines, CALC_SCOPE_NOTE, collectCalcSources, sourcesAbove } from "./chain";
import { DiagramAutoLoadContext } from "../diagram/auto-load";
import {
  isCommentLine,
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
import { computeTableDisplayNames } from "../../features/table-meta/auto-name";
import { useTableMetaStoreOptional } from "../../features/table-meta/store";
// BlockNote の render は React ツリー外でも呼ばれ得るため Context 不要の t を使う
import { getLocale, t, useLocaleSubscription } from "../../i18n";
import { setCalcTranslator } from "./engine";
import { displayResult } from "./result-display";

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
    },
    content: "none" as const,
  },
  {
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
      // 共有フォルダの他人のノートの式は、開いただけでは動かさない（図ブロックと同じ扱い）
      const mayEvaluate = useContext(DiagramAutoLoadContext);
      // ふだんは結果だけ。まだ何も書いていないブロックは、式の欄から始める
      const [opened, setOpened] = useState(() => editable && source.trim() === "");
      /** 表の見せ方の材料。null は評価待ち、"unavailable" は式と保存された値だけを見せる */
      const [view, setView] = useState<{ own: CalcView; whole: CalcView; borrowed: { name: string; label?: string; blockId: string }[] } | null | "unavailable">(
        () => (editable || mayEvaluate ? null : "unavailable"),
      );

      const [draft, setDraft] = useState(source);
      const [results, setResults] = useState<CalcLineResult[]>(() => parseCalcResults(savedResults));
      const [copiedLine, setCopiedLine] = useState<number | null>(null);
      // 式と結果を目で結ぶ: 触れている行を左右まとめて薄く塗る
      const [hoveredLine, setHoveredLine] = useState<number | null>(null);
      // キーボードで表へ送るボタンに来た行（ボタンを見せる）
      const [focusedLine, setFocusedLine] = useState<number | null>(null);
      // 式の欄で右に続きがあるときだけ、右端をぼかす（結果の欄は行ごとに「…」で切る）
      const resultsScrollRef = useRef<HTMLDivElement>(null);
      const [sourceFade, setSourceFade] = useState(false);
      // 表参照の入力補完（table[ / col( の途中で表名・列名の候補を出す）
      const [suggest, setSuggest] = useState<CalcSuggestion | null>(null);
      const [suggestIndex, setSuggestIndex] = useState(0);
      // 「?」で開く関数の一覧
      const [helpOpen, setHelpOpen] = useState(false);
      const helpBtnRef = useRef<HTMLButtonElement>(null);
      const helpBoxRef = useRef<HTMLDivElement>(null);
      // 書き戻し先ピッカー（⇥ で開く。表 → 列の 2 段選択）
      const [picker, setPicker] = useState<{ varName: string; tableName: string | null } | null>(null);
      const textareaRef = useRef<HTMLTextAreaElement>(null);
      const sourceReadonlyRef = useRef<HTMLDivElement>(null);
      // 評価の順序が入れ替わっても古い結果で上書きしないための世代カウンタ
      const evalGen = useRef(0);

      // 外部（undo・別ペイン編集）で source が変わったら下書きも追従させる
      const lastCommitted = useRef(source);
      useEffect(() => {
        if (source !== lastCommitted.current) {
          lastCommitted.current = source;
          setDraft(source);
        }
      }, [source]);

      // 名前も同じパターン（IME 入力中に updateBlock しないよう blur/Enter で確定）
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

      const refreshSuggest = (value: string, caret: number) => {
        setSuggest(computeCalcSuggestion(value, caret, tableIndex, rowNames));
        setSuggestIndex(0);
      };

      const applySuggestionAt = (item: string) => {
        if (!suggest) return;
        // 表名を確定した瞬間に、その表が無名（自動名）ならキャプションへ昇格して
        // 固定する。自動名は文書順で振り直されるため、参照がズレるのを防ぐ
        if (suggest.kind === "table" && tableStore) {
          const blockId = tableStore.tableBlockIds?.[item];
          if (blockId && !tableStore.getCaption(blockId)) {
            tableStore.setCaption(blockId, item);
          }
        }
        const caret = textareaRef.current?.selectionStart ?? draft.length;
        const r = applyCalcSuggestion(draft, caret, suggest, item);
        setDraft(r.text);
        commit(r.text);
        // React の再描画で caret が末尾に飛ぶので置き直す
        requestAnimationFrame(() => {
          const el = textareaRef.current;
          if (el) {
            el.focus();
            el.setSelectionRange(r.caret, r.caret);
          }
        });
        // 表名の確定は列名の候補へそのまま繋がる
        refreshSuggest(r.text, r.caret);
      };

      // 一覧から選んだ関数を caret 位置へ入れる（col なら、そのまま表名の候補が開く）
      const insertFunctionFromHelp = (name: string) => {
        const el = textareaRef.current;
        const caret = el?.selectionStart ?? draft.length;
        const r = insertCalcFunction(draft, caret, name);
        setDraft(r.text);
        commit(r.text);
        setHelpOpen(false);
        requestAnimationFrame(() => {
          const ta = textareaRef.current;
          if (ta) {
            ta.focus();
            ta.setSelectionRange(r.caret, r.caret);
          }
          refreshSuggest(r.text, r.caret);
        });
      };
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
        if (target) next[varName] = target;
        else delete next[varName];
        commit(draft, undefined, next);
        setPicker(null);
      };
      // データ表へは既存の列に書けない（素材が正）ので、新しい列の名前を入れて足す。
      // 既定は変数名（`d = …` なら列「d」）
      const [newColumnName, setNewColumnName] = useState("");
      // ピッカーは body 直下へ出し、結果列の下（収まらなければ上）に画面へ収めて置く
      // （本文の枠の overflow で切れないように。位置は AnchoredPortal が実寸で決める）
      const pickerAnchorRef = useRef<HTMLDivElement>(null);
      const sourceWrapRef = useRef<HTMLDivElement>(null);
      useEffect(() => {
        if (picker) setNewColumnName(picker.varName);
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, [picker?.varName]);
      const pickedBlockId = picker?.tableName ? tableStore?.tableBlockIds?.[picker.tableName] : undefined;
      const pickedIsDataTable =
        !!pickedBlockId && !!tableStore?.dataTableBlockIds?.includes(pickedBlockId);
      const pickedColumns = picker?.tableName
        ? Object.keys(tableStore?.tableColumns?.[picker.tableName] ?? {})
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

      const hasMoreRight = (el: HTMLElement | null) => !!el && el.scrollLeft + el.clientWidth < el.scrollWidth - 1;
      const measureFades = () => {
        setSourceFade(hasMoreRight(textareaRef.current ?? sourceReadonlyRef.current));
      };
      useLayoutEffect(measureFades);
      useEffect(() => {
        const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(() => measureFades());
        if (resultsScrollRef.current) ro?.observe(resultsScrollRef.current);
        if (textareaRef.current) ro?.observe(textareaRef.current);
        return () => ro?.disconnect();
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, []);
      /** 式の欄の上の位置から行番号を出す（textarea は行ごとの要素を持たないため） */
      const lineAtPointer = (el: HTMLElement, clientY: number) => {
        const cs = getComputedStyle(el);
        const lh = parseFloat(cs.lineHeight) || 22;
        const y = clientY - el.getBoundingClientRect().top - (parseFloat(cs.paddingTop) || 0) + el.scrollTop;
        const i = Math.floor(y / lh);
        return i >= 0 && i < lines.length ? i : null;
      };

      const showView = (whole: CalcView | null) => {
        if (!whole || whole.failed) return setView("unavailable");
        const from = borrowed.length;
        setView({
          whole,
          own: from === 0 ? whole : sliceView(whole, from, whole.lines.length),
          borrowed: borrowedItems(whole, from, whole.lines.length).map((i) => ({
            name: i.name,
            label: i.label,
            blockId: borrowed[Number(i.id.slice("line:".length))]?.blockId ?? "",
          })),
        });
      };
      /** 借りた変数を作っているブロックへ移って、枠を少しのあいだ光らせる */
      const jumpTo = (blockId: string, inner = '[data-test="calc-block"]') => {
        const root = shellRef.current?.closest(".bn-editor") ?? document;
        const el = root.querySelector<HTMLElement>(`[data-id=${JSON.stringify(blockId)}] ${inner}`);
        el?.scrollIntoView?.({ behavior: "smooth", block: "center" });
        el?.animate?.([{ boxShadow: "0 0 0 2px var(--color-primary)" }, { boxShadow: "0 0 0 2px transparent" }], { duration: 1400 });
      };
      const shellRef = useRef<HTMLDivElement>(null);

      /** 結果の表を、計算のすぐ下にふつうの表ブロックとして取り出す。以後は書き戻しで中身が追う */
      const extract = (group: CalcViewGroup) => {
        const editor = props.editor as any;
        const liveIds = new Set(Object.values(tableStore?.tableBlockIds ?? {}));
        // 消した表へのつながりは、ここで片付ける
        const kept = Object.fromEntries(Object.entries(targets).filter(([, x]) => !isExtractTarget(x) || liveIds.has(x.tableBlockId)));
        const plan = planExtraction(group, {
          source: draft,
          borrowed: borrowed.map((b) => b.line),
          targets: kept,
          tables: tableIndex,
          rowNames,
          prettyUnit,
          rowNameHeader: t("calc.view.rowNameHeader"),
        });
        const table = toTableBlock({ headers: plan.headers, rows: plan.rows } as Parameters<typeof toTableBlock>[0]);
        if (!table) return;
        const run = () => {
          const [inserted] = editor.insertBlocks([{ ...table, content: { ...table.content, headerRows: 1 } }], props.block.id, "after");
          commit(plan.source, undefined, { ...kept, ...plan.targets(inserted.id) });
          return inserted.id as string;
        };
        const id: string = typeof editor.transact === "function" ? editor.transact(run) : run();
        setDraft(plan.source);
        const used = new Set(Object.keys(tableStore?.tableBlockIds ?? {}));
        const base = t("calc.view.toTableName", { name: calcName || t("calc.label") });
        let name = base;
        for (let n = 2; used.has(name); n += 1) name = `${base} ${n}`;
        tableStore?.setCaption(id, name);
        requestAnimationFrame(() => jumpTo(id, "table"));
      };
      const tableActions = (group: CalcViewGroup) => {
        const made = extractedTableOf(group, fullSource.split("\n"), targets, new Set(Object.values(tableStore?.tableBlockIds ?? {})));
        const tooLong = !made && group.rowCount > DOC_TABLE_HARD_MAX_ROWS;
        return (
          <button
            type="button"
            data-calc-ui
            data-test="calc-to-table"
            aria-disabled={tooLong}
            data-tooltip={made ? undefined : tooLong ? t("calc.view.toTableTooLong", { n: DOC_TABLE_HARD_MAX_ROWS.toLocaleString() }) : t("calc.view.toTableHint")}
            onClick={() => (made ? jumpTo(made, "table") : !tooLong && extract(group))}
            style={{ ...styles.toTable, ...(tooLong ? styles.writebackDisabled : {}) }}
          >
            <Table2 size={12} strokeWidth={2} />
            {t(made ? "calc.view.goToTable" : "calc.view.toTable")}
          </button>
        );
      };

      // 入力から少し置いて評価。結果はスナップショットとして props にも保存する
      useEffect(() => {
        if (!editable && !mayEvaluate) return;
        const gen = ++evalGen.current;
        const evaluateNow = async () => {
          if (!editable) {
            // 読むだけの画面では、計算し直した値が保存された値と同じときだけ表で見せる。
            // 違えば（表が届いていない・計算の作りが変わった）、記録した値のほうを見せる
            const whole = await buildCalcView(fullSource, tableIndex ?? undefined, rowNames ?? undefined, { unitsFirst: linked });
            if (gen !== evalGen.current) return;
            const own = whole.lines.slice(borrowed.length);
            const saved = parseCalcResults(savedResults);
            const same = own.length === saved.length && own.every((l, i) => l.kind === saved[i].kind && (l.kind !== "value" || l.text === saved[i].text));
            showView(same ? whole : null);
            return;
          }
          // 書き戻し先ごとに、飛ばす基準行を先に決める。cell() で書き戻し先と同じ列を
          // 読んでいる行は書かずに残し（上書きすると循環する）、計算値が表の値と合うかを確かめる
          const readCells = extractReadCells(fullSource);
          const plans = Object.entries(targets).filter(([, target]) => !isExtractTarget(target)).map(([name, target]) => {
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
          // 「表ブロックにする」で取り出した列。自分が読んでいる列には書かない（回り続けるため）
          const reading = extractReadColumns(fullSource);
          const extracted = Object.entries(targets).flatMap(([key, target]) => {
            const from = isExtractTarget(target) ? extractSourceOf(key) : null;
            return from && !reading.has(`${tableNameOfId(target.tableBlockId)} ${target.column}`) ? [{ target, from }] : [];
          });
          const extractedNames = extracted.flatMap(({ target, from }) => ("name" in from ? [{ name: from.name, unit: target.unit ?? "" }] : []));
          const outcome = await buildCalcView(fullSource, tableIndex ?? undefined, rowNames ?? undefined, {
            unitsFirst: linked,
            exportNames: Object.keys(targets).filter((n) => assigned.has(n)),
            references: references.filter((r) => assigned.has(r.name)),
            columns: extractedNames,
          });
          const { exports } = outcome;
          if (gen !== evalGen.current) return;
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
              const texts = exports[plan.name];
              if (!texts || plan.unresolved) continue;
              requests.push({
                ...plan.target,
                texts,
                ...(calcName ? { calcName } : {}),
                ...(plan.skipRows.length > 0 ? { skipRows: plan.skipRows } : {}),
              });
            }
            let nth = 0;
            for (const { target, from } of extracted) {
              const texts = "name" in from ? outcome.columnTexts[nth++] : readColumnTexts(from, tableIndex, rowNames);
              if (!texts) continue;
              requests.push({ tableBlockId: target.tableBlockId, column: target.column, texts, grow: true, ...(calcName ? { calcName } : {}) });
            }
            tableStore.setCalcWriteback(props.block.id, requests.length > 0 ? requests : null);
          }
          // 評価中にさらに入力が進んでいたら、その評価に任せる
          if (draft === lastCommitted.current) {
            commit(draft, evaluated);
          }
        };
        const timer = setTimeout(() => {
          evaluateNow().catch(() => {
            if (gen === evalGen.current) showView(null);
          });
        }, 200);
        return () => clearTimeout(timer);
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, [draft, editable, mayEvaluate, linked, borrowedSignature, tableSignature, tableIdsSignature, savedTargets]);

      // ブロックが消えたら宣言も消す（残ると表が同期され続ける）
      useEffect(() => {
        const blockId = props.block.id;
        return () => {
          tableStore?.setCalcWriteback(blockId, null);
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, []);

      const copyResult = (index: number, text: string) => {
        void navigator.clipboard?.writeText(text);
        setCopiedLine(index);
        setTimeout(() => setCopiedLine((cur) => (cur === index ? null : cur)), 1200);
      };

      const lines = draft.split("\n");
      const empty = draft.trim() === "";
      // 表で見せられないとき（共有の閲覧など）は、式をいつも見せる
      const showFormulas = opened || view === "unavailable";

      return (
        <div ref={shellRef} data-test="calc-block" contentEditable={false} style={styles.shell}>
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
                  onKeyDown={(e) => {
                    e.stopPropagation();
                    if (e.key === "Enter" && !(e.nativeEvent as { isComposing?: boolean }).isComposing) {
                      (e.target as HTMLInputElement).blur();
                    }
                  }}
                  style={styles.nameInput}
                />
              ) : (
                calcName || t("calc.label")
              )}
            </span>
            {view && view !== "unavailable" && view.borrowed.length > 0 && (
              <span data-test="calc-borrowed" style={styles.borrowed}>
                {t("calc.view.borrowed")}:
                {view.borrowed.map((b) => (
                  <button key={`${b.blockId}:${b.name}`} type="button" data-tooltip={b.label} onClick={() => jumpTo(b.blockId)} style={styles.borrowedName}>
                    {b.name}
                  </button>
                ))}
              </span>
            )}
            {editable && showFormulas && (
              <button
                ref={helpBtnRef}
                type="button"
                data-test="calc-help-btn"
                aria-label={t("calc.fnHelp")}
                aria-expanded={helpOpen}
                data-tooltip={helpOpen ? undefined : t("calc.fnHelp")}
                onClick={() => setHelpOpen((v) => !v)}
                style={{ ...styles.helpBtn, ...(helpOpen ? styles.helpBtnActive : {}) }}
              >
                <HelpCircle size={14} strokeWidth={2} />
              </button>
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
            {view !== "unavailable" && (
              <button
                type="button"
                data-calc-ui
                data-test="calc-edit-btn"
                aria-expanded={opened}
                onClick={() => setOpened(!opened)}
                style={styles.editBtn}
              >
                {t(opened ? "calc.view.close" : editable ? "calc.view.edit" : "calc.view.showFormula")}
              </button>
            )}
          </div>
          {/* 閉じていても DOM には残す（印刷・PDF では式も刷るため。print-note.ts が開く） */}
          <div data-calc-formulas style={{ ...styles.body, ...(showFormulas ? {} : { display: "none" }) }}>
            {/* 左: ソース入力（行を折り返すと右の結果列とズレるため折り返さない） */}
            {editable ? (
              <div ref={sourceWrapRef} style={styles.sourceWrap}>
                <textarea
                  ref={textareaRef}
                  // PDF 書き出しがソース列を識別して差し替えるための目印
                  data-calc-source
                  value={draft}
                  wrap="off"
                  spellCheck={false}
                  placeholder={t("calc.placeholder")}
                  rows={Math.max(lines.length, 1)}
                  onChange={(e) => {
                    setDraft(e.target.value);
                    // 入力のたびに永続化する（保存漏れを作らない）。結果は評価後に追記
                    commit(e.target.value);
                    refreshSuggest(e.target.value, e.target.selectionStart ?? e.target.value.length);
                  }}
                  // BlockNote 側にキーを渡すとブロック削除・改行挿入と競合するため止める。
                  // 補完が開いている間は ↑↓ / Enter / Tab / Esc を候補操作に使う
                  onKeyDown={(e) => {
                    e.stopPropagation();
                    if (!suggest || suggest.items.length === 0) return;
                    if ((e.nativeEvent as { isComposing?: boolean }).isComposing) return;
                    // 見えている候補の中だけで回す（items が最大数より多いと印が画面の外へ消える）
                    const shown = Math.min(suggest.items.length, SUGGEST_MAX);
                    if (e.key === "ArrowDown") {
                      e.preventDefault();
                      setSuggestIndex((i) => (i + 1) % shown);
                    } else if (e.key === "ArrowUp") {
                      e.preventDefault();
                      setSuggestIndex((i) => (i - 1 + shown) % shown);
                    } else if (e.key === "Enter" && suggest.kind === "function") {
                      // 関数名の候補は変数名の打ちかけにも出るので、Enter は改行のまま通す
                      setSuggest(null);
                    } else if (e.key === "Enter" || e.key === "Tab") {
                      e.preventDefault();
                      applySuggestionAt(suggest.items[suggestIndex] ?? suggest.items[0]);
                    } else if (e.key === "Escape") {
                      e.preventDefault();
                      setSuggest(null);
                    }
                  }}
                  onBlur={() => setSuggest(null)}
                  onScroll={measureFades}
                  onMouseMove={(e) => setHoveredLine(lineAtPointer(e.currentTarget, e.clientY))}
                  onMouseLeave={() => setHoveredLine(null)}
                  style={{ ...styles.textarea, ...(sourceFade ? styles.fadeRight : {}) }}
                />
                {/* 触れている行の帯（textarea の下に敷く） */}
                {hoveredLine !== null && (
                  <div
                    aria-hidden
                    style={{ ...styles.sourceHoverBand, top: `calc(6px + ${hoveredLine * LINE_HEIGHT}em)` }}
                  />
                )}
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
                            <span>{t(calcFunctionSigKey(item))}</span>
                            <span style={styles.helpDesc}>{t(calcFunctionDescKey(item))}</span>
                          </button>
                        ))}
                        <div style={styles.suggestHint}>{t("calc.fnTabHint")}</div>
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
            ) : (
              <div
                data-calc-source
                ref={sourceReadonlyRef}
                onScroll={measureFades}
                style={{ ...styles.sourceReadonly, ...(sourceFade ? styles.fadeRight : {}) }}
              >
                {lines.map((line, i) => (
                  <div
                    key={i}
                    onMouseEnter={() => setHoveredLine(i)}
                    onMouseLeave={() => setHoveredLine(null)}
                    style={{ ...(isCommentLine(line) ? styles.commentLine : styles.sourceLine), ...(hoveredLine === i ? styles.lineHover : {}) }}
                  >
                    {line || " "}
                  </div>
                ))}
              </div>
            )}

            {/* 右: 行ごとの評価結果（クリックでコピー）と、表へ送るボタンの列。
                ボタンの列は横送りの外に置く（値がはみ出してもボタンが見えなくならない） */}
            {!empty && (
              <div ref={pickerAnchorRef} style={styles.resultsColWrap}>
              <div
                data-calc-results
                ref={resultsScrollRef}
                style={styles.resultsCol}
              >
                {lines.map((line, i) => {
                  const r = results[i];
                  const rowStyle = { ...styles.resultLine, ...(hoveredLine === i ? styles.lineHover : {}) };
                  const hover = { onMouseEnter: () => setHoveredLine(i), onMouseLeave: () => setHoveredLine(null) };
                  if (!r || r.kind === "empty" || r.kind === "comment") {
                    return <div key={i} style={rowStyle} {...hover}>{"\u00a0"}</div>;
                  }
                  if (r.kind === "error") {
                    return (
                      <div key={i} style={{ ...rowStyle, ...styles.resultError }} data-tooltip={r.text} {...hover}>
                        {t("calc.errorMark")}
                      </div>
                    );
                  }
                  // 長い配列は先頭と末尾だけ・桁も詰めて見せる（コピーは元の全体）。
                  // 要素数は列に出すと狭い欄の幅を食い、単位とも紛れるので、ツールチップにだけ添える
                  const shown = displayResult(r.text ?? "");
                  const countLabel = shown.count !== undefined
                    ? t("calc.resultCount", { n: shown.count.toLocaleString() })
                    : undefined;
                  return (
                    <div key={i} style={{ ...rowStyle, ...styles.resultRow }} {...hover}>
                      <span
                        style={styles.resultValue}
                        // 欄に収まらず「…」で切れたときも読めるよう、縮めた値はツールチップにも出す
                        data-tooltip={r.detail ?? (countLabel !== undefined ? `${shown.text}\n${countLabel}\n${t("calc.clickToCopy")}` : t("calc.clickToCopy"))}
                        onClick={() => copyResult(i, r.text ?? "")}
                      >
                        {copiedLine === i ? t("calc.copied") : shown.text || "\u00a0"}
                      </span>
                      {/* 値は出せたが鵜呑みにできない行（フィット範囲外の外挿など） */}
                      {r.warn && (
                        <span style={styles.resultWarn} data-tooltip={r.warn} role="img" aria-label={t("calc.warnMark")}>
                          <AlertTriangle size={12} strokeWidth={2} />
                        </span>
                      )}
                    </div>
                  );
                })}
              </div>
              {editable && (
                <div style={styles.gutter}>
                  {lines.map((line, i) => {
                    const r = results[i];
                    const hover = { onMouseEnter: () => setHoveredLine(i), onMouseLeave: () => setHoveredLine(null) };
                    if (!r || r.kind !== "value") {
                      return <div key={i} style={{ ...styles.gutterLine, ...(hoveredLine === i ? styles.lineHover : {}) }} {...hover} />;
                    }
                    const varName = assignedVariableOf(line);
                    const target = varName ? targets[varName] : undefined;
                    const targetLabel = target
                      ? `${tableNameOfId(target.tableBlockId) ?? "?"}.${target.column}`
                      : undefined;
                    // 表へ送っている行は常に、ほかの行はその行に触れているとき・フォーカスのあるときだけ見せる
                    const visible = !!target || hoveredLine === i || focusedLine === i || (!!varName && picker?.varName === varName);
                    return (
                      <div key={i} style={{ ...styles.gutterLine, ...(hoveredLine === i ? styles.lineHover : {}) }} {...hover}>
                        <button
                          type="button"
                          data-test="calc-writeback-btn"
                          aria-label={targetLabel ?? (varName ? t("calc.writeToTable") : t("calc.writeToTableAutoName"))}
                          data-tooltip={
                            targetLabel ??
                            (varName ? t("calc.writeToTable") : t("calc.writeToTableAutoName"))
                          }
                          onFocus={() => setFocusedLine(i)}
                          onBlur={() => setFocusedLine(null)}
                          onClick={() => {
                            if (varName) {
                              setPicker((cur) =>
                                cur?.varName === varName ? null : { varName, tableName: null }
                              );
                              return;
                            }
                            // 変数の無い式: 書き戻し先は変数名で紐付けるので、押した瞬間に
                            // 名付けて（v1 = 式）からピッカーを開く。名前は後から書き換えられる
                            const name = autoVariableName(draft);
                            const next = lines
                              .map((l, j) => (j === i ? `${name} = ${l.trim()}` : l))
                              .join("\n");
                            setDraft(next);
                            commit(next);
                            setPicker({ varName: name, tableName: null });
                          }}
                          style={{
                            ...styles.writebackBtn,
                            ...(target ? styles.writebackBtnActive : {}),
                            opacity: visible ? 1 : 0,
                          }}
                        >
                          <ArrowRightToLine size={12} strokeWidth={2} />
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
              {picker && (
                <AnchoredPortal
                  anchor={pickerAnchorRef.current}
                  placement="bottom-end"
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
                      const current = targets[picker.varName];
                      const isTargetTable =
                        !!current && tableStore?.tableBlockIds?.[name] === current.tableBlockId;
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
                            const blockId = tableStore?.tableBlockIds?.[name];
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
                    {targets[picker.varName] && (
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
                      {Object.keys(tableStore?.tableColumns?.[picker.tableName] ?? {}).map((column) => {
                        // cell() で 1 セルだけ読んでいる列は、ふつうの表なら書ける（その行を飛ばす）。
                        // データ表の計算列は行を飛ばせない（linked.ts が全行を作る）ので読み先として扱う
                        const reads =
                          readColumns.has(`${picker.tableName} ${column}`) ||
                          (pickedIsDataTable &&
                            readCellsInDraft.some((c) => c.table === picker.tableName && c.column === column));
                        const blockId = tableStore?.tableBlockIds?.[picker.tableName ?? ""];
                        const current = targets[picker.varName];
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
                            onKeyDown={(e) => {
                              e.stopPropagation();
                              if (e.key === "Enter" && !(e.nativeEvent as { isComposing?: boolean }).isComposing) {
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
            )}
          </div>
          {editable && opened && (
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
          {!empty && view === null && !showFormulas && <div style={styles.emptyNote}>{t("calc.view.computing")}</div>}
          {!empty && view && view !== "unavailable" && <CalcTableView view={view.own} whole={view.whole} autoSelect={false} actionsOf={editable && tableStore ? tableActions : undefined} />}
          {empty && !editable && (
            <div style={styles.emptyNote}>{t("calc.placeholder")}</div>
          )}
        </div>
      );
    },
  },
);

const mono = "ui-monospace, SFMono-Regular, Menlo, monospace";
const LINE_HEIGHT = 1.7;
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
  borrowed: { display: "inline-flex", flexWrap: "wrap", alignItems: "center", gap: 6 },
  borrowedName: {
    border: "none",
    padding: 0,
    background: "transparent",
    color: "var(--color-primary)",
    fontFamily: mono,
    fontSize: 12,
    textDecoration: "underline",
    textUnderlineOffset: 2,
    cursor: "pointer",
  },
  toTable: {
    display: "inline-flex",
    alignItems: "center",
    gap: 4,
    padding: "1px 6px",
    border: "none",
    borderRadius: 4,
    background: "transparent",
    color: "inherit",
    font: "inherit",
    cursor: "pointer",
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
  writebackBtnText: {
    fontSize: 10,
    maxWidth: 140,
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  },
  body: {
    // 式と結果を 1 つの白い枠にまとめ、間は細い仕切りだけにする（枠の入れ子にしない）
    display: "flex",
    alignItems: "stretch",
    border: "1px solid var(--color-border)",
    borderRadius: 6,
    background: "var(--color-card)",
    overflow: "hidden",
  },
  sourceWrap: {
    flex: 1,
    minWidth: 0,
    position: "relative",
    display: "flex",
  },
  textarea: {
    flex: 1,
    minWidth: 0,
    position: "relative",
    zIndex: 1,
    resize: "none",
    padding: "6px 10px",
    border: "none",
    borderRadius: 0,
    background: "transparent",
    color: "var(--color-foreground)",
    fontFamily: mono,
    fontSize: 13,
    lineHeight: LINE_HEIGHT,
    outline: "none",
    overflowX: "auto",
    whiteSpace: "pre",
  },
  sourceReadonly: {
    flex: 1,
    minWidth: 0,
    padding: "6px 10px",
    fontFamily: mono,
    fontSize: 13,
    lineHeight: LINE_HEIGHT,
    overflowX: "auto",
  },
  sourceLine: {
    whiteSpace: "pre",
    color: "var(--color-foreground)",
  },
  commentLine: {
    whiteSpace: "pre",
    color: "var(--color-text-tertiary)",
  },
  resultsColWrap: {
    flexShrink: 0,
    maxWidth: "45%",
    position: "relative",
    display: "flex",
    // 結果の側だけ、紙の色でごく薄く塗って式と分ける
    borderLeft: "1px solid var(--color-border-subtle)",
    background: "var(--paper-2)",
  },
  resultsCol: {
    flex: 1,
    minWidth: 0,
    padding: "6px 4px 6px 10px",
    fontFamily: mono,
    fontSize: 13,
    lineHeight: LINE_HEIGHT,
    textAlign: "right",
    // 横には送らない。収まらない値は行ごとに「…」で切り、個数と警告の印は必ず見せる
    overflow: "hidden",
  },
  resultLine: {
    whiteSpace: "pre",
    minHeight: `${LINE_HEIGHT}em`,
  },
  resultRow: {
    // 右寄せは justify-content ではなく、先頭の値の margin-left: auto で行う。
    // justify-content: flex-end だと、はみ出た分が左へ出て横スクロールでも届かない
    display: "flex",
    alignItems: "center",
    gap: 4,
  },
  resultValue: {
    marginLeft: "auto",
    minWidth: 0,
    overflow: "hidden",
    textOverflow: "ellipsis",
    color: "var(--color-primary)",
    cursor: "pointer",
  },
  // 表へ送るボタンの列。横送りの外に固定する
  gutter: {
    flexShrink: 0,
    width: 24,
    padding: "6px 2px 6px 0",
    fontSize: 13,
    lineHeight: LINE_HEIGHT,
  },
  gutterLine: {
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    minHeight: `${LINE_HEIGHT}em`,
  },
  // 触れている行の帯（式の側・結果の側・ボタンの列で同じ色）
  lineHover: {
    background: "color-mix(in oklab, var(--color-primary) 7%, transparent)",
  },
  sourceHoverBand: {
    position: "absolute",
    left: 0,
    right: 0,
    fontSize: 13,
    height: `${LINE_HEIGHT}em`,
    background: "color-mix(in oklab, var(--color-primary) 7%, transparent)",
    pointerEvents: "none",
  },
  // 右に続きがあるときの、右端のぼかし
  fadeRight: {
    maskImage: "linear-gradient(to right, #000 calc(100% - 28px), transparent)",
    WebkitMaskImage: "linear-gradient(to right, #000 calc(100% - 28px), transparent)",
  },
  resultWarn: {
    flexShrink: 0,
    display: "inline-flex",
    alignItems: "center",
    color: "var(--color-warning)",
    cursor: "help",
  },
  writebackBtn: {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    gap: 3,
    minWidth: 18,
    height: 18,
    padding: "0 3px",
    border: "none",
    borderRadius: 4,
    background: "transparent",
    color: "var(--color-text-tertiary)",
    cursor: "pointer",
    flexShrink: 0,
  },
  writebackBtnActive: {
    color: "var(--color-primary)",
    background: "var(--color-muted)",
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
  resultError: {
    color: "var(--color-error)",
    cursor: "help",
  },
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
