// ノートの印刷 / PDF 書き出し
//
// ブラウザ（および Tauri の WebView）の印刷機能に載せる。以前は html2pdf.js で
// 画面を html2canvas にかけて JPEG 化し、それを jsPDF に貼って直接ダウンロードして
// いたが、その方式には構造的な弱点があった:
//   - 出力が画像なので文字を選択・検索できず、拡大すると滲む
//   - html2canvas が CSS を完全には解釈しないため、色（oklch）や SVG の寸法を
//     書き出し側で潰して回る必要があり、崩れるたびに個別のハックが増える
//   - プレビューが無く、崩れていても出してみるまで分からない
// 印刷経路ならレンダリングはブラウザ自身が行うので、文字はベクターのまま残り、
// ユーザーは用紙・余白・倍率を選べて、保存前にプレビューで確認できる。
//
// 画面をそのまま印刷するのではなく、印刷用のツリーを組み立てて body 直下に置き、
// @media print でそれ以外を隠す（スタイルは app.css の印刷セクション）。
// 画面の DOM を直接使わないのは、タイトル・日時・ラベル一覧・PROV グラフといった
// 画面には無い要素を足す必要があり、逆にエディタの操作 UI は落とす必要があるため。
// 組み立てたツリーには画面と同じ CSS が当たるので、見え方は画面に近いまま保てる。

import cytoscape from "cytoscape";
import { invoke } from "@tauri-apps/api/core";
import { EditorView } from "@codemirror/view";
import { t } from "../../i18n";
import type { ProvJsonLd } from "../prov-generator";
import { provToCytoscapeElements, cyStyles, applyElkLayout, withoutCalculations } from "../prov-generator";
import { isTauri } from "../../lib/platform";
import type { PaperSize } from "../../lib/document-types";
import { PRINT_PAGE_CONTENT_HEIGHT_PX } from "../paper-mode/paper-layout";
import { provDocToFlowGraph } from "../network-graph/activity-graph-adapter";
import type { FlowGraphData } from "../network-graph/activity-graph-adapter";
import { buildPrintFlowSvg, choosePrintFlow, type PrintFlowKind } from "./print-flow";
import { sanitizeFilename } from "../markdown-export/filenames";
import { replaceDataTablesForPrint } from "../../blocks/data-table/print";
import { STEP_HIDDEN_TABLE_CLASS } from "../../blocks/step/step-fields-hidden-plugin";
import { overlayImageAnnotations } from "./overlay-annotations";
import { alignNumericColumnsInDom } from "../table-meta/numeric-columns";

/** 印刷用ルートの id（app.css の印刷セクションと対になる） */
const PRINT_ROOT_ID = "graphium-print-root";


/**
 * PROV グラフを PNG 画像として生成（オフスクリーン Cytoscape）
 */
async function renderProvGraphToPng(doc: ProvJsonLd): Promise<string | null> {
  const elements = provToCytoscapeElements(doc);
  if (elements.length === 0) return null;

  const container = document.createElement("div");
  container.style.width = "800px";
  container.style.height = "600px";
  container.style.position = "absolute";
  container.style.left = "-9999px";
  container.style.top = "-9999px";
  document.body.appendChild(container);

  try {
    const cy = cytoscape({
      container,
      elements,
      style: cyStyles,
      layout: { name: "preset" },
      userZoomingEnabled: false,
      userPanningEnabled: false,
    });

    cy.layout({ name: "breadthfirst", directed: true, spacingFactor: 1.5 } as any).run();
    cy.fit(undefined, 20);
    try {
      await applyElkLayout(cy);
      cy.fit(undefined, 20);
    } catch {
      // breadthfirst レイアウトを維持
    }

    const png = cy.png({ output: "base64uri", scale: 2, bg: "#fafdf7" });
    cy.destroy();
    return png;
  } finally {
    document.body.removeChild(container);
  }
}

/** canvas（PDF のページなど）は複製しても絵が写らず白紙になるので、いまの絵を画像にして置き換える */
function freezeCanvases(source: HTMLElement, clone: HTMLElement): void {
  const originals = source.querySelectorAll("canvas");
  clone.querySelectorAll("canvas").forEach((copy, i) => {
    const original = originals[i];
    try {
      const canvasDataUrl = original.toDataURL("image/png");
      if (!canvasDataUrl?.startsWith("data:image/")) return;
      const img = copy.ownerDocument.createElement("img");
      img.src = canvasDataUrl;
      img.className = copy.className;
      img.style.cssText = copy.style.cssText;
      copy.replaceWith(img);
    } catch (err) {
      // 絵を取り出せない canvas（外の画像を描いたもの）は、そのまま残す
      console.warn("[print] canvas を画像にできませんでした:", err);
    }
  });
}

/** エディタの操作 UI を落として、本文だけのクローンを作る（テストから直接叩く） */
export function cloneEditorContent(editorElement: HTMLElement): HTMLElement {
  const clone = editorElement.cloneNode(true) as HTMLElement;
  // ほかの要素を外す前に行う（元と複製の canvas を並び順で対にする）
  freezeCanvases(editorElement, clone);

  // サイドメニュー・プラスボタン
  clone
    .querySelectorAll(
      '[data-side-menu], [class*="sideMenu"], [class*="dragHandle"], [data-node-type="blockGroup"] > [data-side-menu-button]',
    )
    .forEach((el) => el.remove());
  // ドラッグハンドル。
  // 中身を持たないブロック（画像・動画・ファイルなど）は本体（.bn-block-content）にも
  // ProseMirror が draggable="true" を付けるので、[data-content-type] は除く。
  // 除かないと画像ブロックごと複製から消え、紙に画像が出ない
  clone
    .querySelectorAll(
      '[class*="DragHandle"], [class*="dragHandle"], [draggable="true"]:not([data-node-type]):not([data-content-type])',
    )
    .forEach((el) => el.remove());
  // 本文の末尾のクリック用の空き（BlockNote の .bn-trailing-block、高さ 30px ほど）。紙には何も刷らないが、
  // ページの末尾まで本文が詰まっているとこの空きだけが次のページに溢れ、白紙のページが 1 枚できる。
  // 改ページの目安もブロックだけを数えるので、ここで外して揃える
  clone.querySelectorAll(".bn-trailing-block").forEach((el) => el.remove());
  dropTailParagraph(clone);
  // 声で書く: チャットへ移した文の目印は画面だけのもの
  clone.querySelectorAll(".gm-voice-ask-mark").forEach((el) => el.remove());
  // 写真の「キャプションを書く」
  clone.querySelectorAll(".gph-image-add-caption").forEach((el) => el.remove());
  // チャートの設定ボタン
  clone.querySelectorAll("[data-chart-ui]").forEach((el) => el.remove());
  // Python ブロックのボタン（実行・コードを開く など）。紙には、画面で見えている結果とコードだけを残す
  clone.querySelectorAll("[data-python-ui]").forEach((el) => el.remove());
  // PDF のページ送り。ページは画面では中で送れるので、紙では 1 ページ全部が見えるように広げる
  clone.querySelectorAll("[data-pdf-ui]").forEach((el) => el.remove());
  clone.querySelectorAll<HTMLElement>("[data-pdf-page]").forEach((el) => {
    el.style.maxHeight = "none";
    el.style.overflow = "visible";
  });
  // データ表は見えている行だけを描くので、素のデータから組んだ静的な表に差し替える
  replaceDataTablesForPrint(editorElement, clone);
  // 閉じたトグルの中身も紙には出す（開閉は CSS が aria-expanded を見る）
  clone.querySelectorAll(".bn-toggle-button").forEach((el) => el.setAttribute("aria-expanded", "true"));
  // 空のトグルの「ブロックを追加」と、データ表の拡大・書き出しのボタン
  clone.querySelectorAll(".bn-toggle-add-block-button, [data-data-table-ui]").forEach((el) => el.remove());
  // 図（Mermaid）の「編集」
  clone.querySelectorAll("[data-diagram-ui]").forEach((el) => el.remove());
  // 計算ブロックのボタン。紙には式と結果の両方を残す（何を計算したかの記録）。
  // 結果の表は、画面では中で送れるので、紙では全部の行が見えるように広げる
  clone.querySelectorAll("[data-calc-ui]").forEach((el) => el.remove());
  // 紙に刷る式は、印刷用の式の一覧（[data-calc-print]。数式の見た目）。あるブロックは、式の欄と入れ替える。
  // 無いブロック（評価しない閲覧など）は、式の欄の文字を刷る
  clone.querySelectorAll<HTMLElement>("[data-calc-formulas]").forEach((el) => {
    const print = el.closest('[data-test="calc-block"]')?.querySelector<HTMLElement>("[data-calc-print]");
    if (print) {
      print.style.display = "";
      el.style.display = "none";
    } else {
      el.style.display = "flex";
    }
  });
  clone.querySelectorAll<HTMLElement>("[data-calc-table-scroll]").forEach((el) => (el.style.maxHeight = "none"));

  // 数値の列の右寄せは、画面では table-meta の CSS（エディタの枠にだけ効く）なので、複製に付け直す。
  // 畳んだ行を落とす前に、全部の行を見て決める（画面と同じ列になる）
  clone
    .querySelectorAll<HTMLTableElement>('[data-content-type="table"] table')
    .forEach((table) => alignNumericColumnsInDom(table));
  addTableCaptions(editorElement, clone);

  // 畳んだ長い表（「あと N 行を表示」）は、画面で見えている行だけを刷る。畳みは
  // table-meta の CSS（エディタの枠にだけ効く）なので、複製には効かない。元の行の
  // 表示を見て、隠れている行を複製から落とし、表の下に省いた行数を書き添える。
  // 全行を刷りたいときは、画面で表を開いてから印刷する（見えているとおりに刷られる）
  dropFoldedTableRows(editorElement, clone);

  // 計算ブロックの式の欄（CodeMirror）を行ごとの div に置き換える。
  // CodeMirror は画面に見えている行だけを DOM に持つので、複製では式が欠けることがある。
  // 式は元の DOM のエディタから全文を拾う（古いノートの textarea も同じ扱い）。
  const sourceOf = (el: Element): string =>
    el instanceof HTMLTextAreaElement ? el.value : (EditorView.findFromDOM(el as HTMLElement)?.state.doc.toString() ?? el.textContent ?? "");
  const SOURCE_SELECTOR = '[data-test="calc-block"] textarea, [data-test="calc-block"] .cm-editor';
  const origAreas = editorElement.querySelectorAll(SOURCE_SELECTOR);
  clone
    .querySelectorAll(SOURCE_SELECTOR)
    .forEach((area, i) => {
      const value = origAreas[i] ? sourceOf(origAreas[i]) : "";
      const box = document.createElement("div");
      box.setAttribute("data-calc-source", "");
      box.className = "graphium-print-calc-source";
      for (const line of value.split("\n")) {
        const row = document.createElement("div");
        row.textContent = line || " ";
        box.appendChild(row);
      }
      area.replaceWith(box);
    });

  showTablesWithBlanks(clone);

  clone.style.padding = "0";
  clone.style.margin = "0";
  clone.classList.add("graphium-print-content");
  return clone;
}

/**
 * 本文の最後の空の段落を 1 つ落とす。表などのあとに続きを書く場所として足した段落が、
 * ページの末尾まで詰まっているノートで白紙のページにならないようにする。
 * 改ページのブロックの直後は、書き手が用意した白いページなので残す
 */
function dropTailParagraph(clone: HTMLElement): void {
  const group = clone.querySelector('[data-node-type="blockGroup"]');
  const last = group?.lastElementChild;
  if (!last || !last.previousElementSibling) return;
  // 子のブロックを持つ段落は、下に中身がある
  if (last.querySelector('[data-node-type="blockGroup"]')) return;
  const content = last.querySelector(".bn-block-content");
  if (content?.getAttribute("data-content-type") !== "paragraph") return;
  if (content.textContent?.trim() || content.querySelector("img:not(.ProseMirror-separator), .katex, [data-inline-content-type]")) return;
  if (last.previousElementSibling.querySelector('[data-content-type="pageBreak"]')) return;
  last.remove();
}

/**
 * ステップの欄に出して隠した表のどれかに空のセルがあるステップは、紙では欄でなく元の表を出す。
 * 印刷した紙の空のセルに手で書き、写真からそのセルへ値を入れる使い方（paper-notes）のため
 */
function showTablesWithBlanks(clone: HTMLElement): void {
  const byStep = new Map<Element, Element[]>();
  clone.querySelectorAll(`.${STEP_HIDDEN_TABLE_CLASS}`).forEach((table) => {
    let step = table.parentElement?.closest('[data-node-type="blockOuter"]');
    while (step && !step.querySelector(":scope > .bn-block > .react-renderer.node-step")) {
      step = step.parentElement?.closest('[data-node-type="blockOuter"]');
    }
    if (step) byStep.set(step, [...(byStep.get(step) ?? []), table]);
  });
  const isBlank = (cell: Element) =>
    !cell.textContent?.trim() && !cell.querySelector("img, a, .katex, [data-inline-content-type]");
  for (const [step, tables] of byStep) {
    const blank = tables.some((table) =>
      [...table.querySelectorAll("tr")].slice(1).some((tr) => [...tr.querySelectorAll("td, th")].some(isBlank)),
    );
    if (!blank) continue;
    tables.forEach((table) => table.classList.remove(STEP_HIDDEN_TABLE_CLASS));
    step.querySelector(":scope > .bn-block > .react-renderer.node-step [data-test=step-fields]")?.remove();
  }
}

/**
 * 表の名前を、複製の表の上に置く。画面の名前は本文の外の層（table-meta の TableCaptionLayer）が
 * 描いているので、複製には入らない。層が出している名前（名前の無い表は「表 N」）をそのまま読み、
 * 紙と画面で違う名前にならないようにする
 */
function addTableCaptions(original: HTMLElement, clone: HTMLElement): void {
  const scope = original.closest("[data-table-fold-scope]");
  if (!scope) return;
  const names = new Map<string, string>();
  // 欄に出して隠した表は名前の行を描かないので、名前だけを別の目印から読む
  scope.querySelectorAll("[data-table-caption-name], [data-hidden-table-name]").forEach((el) => {
    const id = el.getAttribute("data-table-caption-row") ?? el.getAttribute("data-hidden-table-id");
    const name = (el.getAttribute("data-table-caption-name") ?? el.getAttribute("data-hidden-table-name"))?.trim();
    if (id && name) names.set(id, name);
  });
  if (names.size === 0) return;
  clone.querySelectorAll('.bn-block-content[data-content-type="table"]').forEach((content) => {
    const name = names.get(content.closest('[data-node-type="blockOuter"]')?.getAttribute("data-id") ?? "");
    if (!name) return;
    // p にすると、エディタの段落の規則（余白 0・文字サイズの継承）が勝ってしまう
    const caption = document.createElement("div");
    caption.className = "graphium-print-table-caption";
    caption.textContent = name;
    content.prepend(caption);
  });
}

/** 畳んだ表の隠れた行を複製から落とし、省いた行数の注記を表の下に足す */
function dropFoldedTableRows(original: HTMLElement, clone: HTMLElement): void {
  const origTables = original.querySelectorAll('[data-content-type="table"]');
  const cloneTables = clone.querySelectorAll('[data-content-type="table"]');
  origTables.forEach((origTable, i) => {
    const cloneTable = cloneTables[i];
    if (!cloneTable) return;
    const origRows = origTable.querySelectorAll("tr");
    const cloneRows = cloneTable.querySelectorAll("tr");
    let dropped = 0;
    origRows.forEach((tr, j) => {
      if (getComputedStyle(tr).display !== "none") return;
      cloneRows[j]?.remove();
      dropped++;
    });
    if (dropped === 0) return;
    const note = document.createElement("p");
    note.className = "graphium-print-folded-rows";
    note.textContent = t("print.foldedRows", { count: String(dropped) });
    cloneTable.appendChild(note);
  });
}

/**
 * ヘッダー（タイトル・ノートの日付・ラベル一覧）を組み立てる（テストから直接叩く）。
 * dateLine はノートの日付の 1 行（source-date/note-date-line）。空なら行を出さない
 */
export function buildHeader(title: string, labels?: Map<string, string>, dateLine?: string): DocumentFragment {
  const frag = document.createDocumentFragment();

  const titleEl = document.createElement("h1");
  titleEl.className = "graphium-print-title";
  titleEl.textContent = title;
  frag.appendChild(titleEl);

  if (dateLine) {
    const dateEl = document.createElement("p");
    dateEl.className = "graphium-print-date";
    dateEl.textContent = dateLine;
    frag.appendChild(dateEl);
  }

  if (labels && labels.size > 0) {
    const container = document.createElement("div");
    container.className = "graphium-print-labels";
    for (const label of [...new Set(labels.values())].sort()) {
      const badge = document.createElement("span");
      badge.textContent = label;
      container.appendChild(badge);
    }
    frag.appendChild(container);
  }

  const hr = document.createElement("hr");
  hr.className = "graphium-print-rule";
  frag.appendChild(hr);
  return frag;
}

/**
 * 改ページをまたがせない図の類（チャート・画像・数式・計算・段組み）。
 * 印刷の改ページ回避（fitContentToPage）と、画面の改ページの目安（paper-mode/measure-print-layout.ts）が
 * 同じ集合を見る。
 */
export const AVOID_BREAK_SELECTOR =
  '[data-test="chart-block"], img, [data-test="math-block"], [data-test="calc-block"], [data-node-type="columnList"]';

/**
 * 計算ブロックを列からはみ出さないように詰める。
 *
 * 計算ブロックは式も結果も折り返さない（折り返すと行の対応がずれる）ため、
 * カラム内など幅が半分になる場所では列からはみ出して隣に重なる。
 * 両方が収まるまでフォントを詰める。片側だけ縮めると行高が変わって
 * 式と結果の行がずれるので、同じ値を両方の列に当てる。
 * 印刷ルートと、改ページの目安の測る木（行の高さが変わるので同じ詰め方をする）の両方で使う。
 */
export function shrinkCalcBlocksToFit(root: HTMLElement): void {
  root.querySelectorAll<HTMLElement>('[data-test="calc-block"]').forEach((block) => {
    const cols = [...block.querySelectorAll<HTMLElement>("[data-calc-source], [data-calc-results]")];
    if (cols.length === 0) return;
    const overflowing = () => cols.some((c) => c.scrollWidth > c.clientWidth + 1);
    for (let size = 13; size > 7 && overflowing(); size -= 0.5) {
      for (const c of cols) c.style.fontSize = `${size - 0.5}px`;
    }
  });
  fitDataTables(root);
  // 結果の表は、画面では横に送れるが紙では送れない。列が切れないよう、幅に収まるまで表ごと縮める
  root.querySelectorAll<HTMLElement>("[data-calc-table-scroll]").forEach((box) => {
    const table = box.querySelector<HTMLElement>("table");
    const overflowing = () => box.scrollWidth > box.clientWidth + 1;
    if (!table || box.clientWidth === 0 || !overflowing()) return;
    // まず見出しを詰めて折り返し、それでも足りない分だけ縮める
    table.style.width = "auto";
    if (!overflowing()) return;
    let zoom = Math.floor((box.clientWidth / box.scrollWidth) * 100);
    do table.style.zoom = String(zoom / 100);
    while (overflowing() && --zoom > 10);
  });
}

/**
 * 列が多くて紙幅に収まらないデータ表を、切れないように詰める。
 * WebKit は縮めても文字が 9px より小さくならないので、縮めるのは 9px 相当（11px × 0.82）まで。
 * 足りなければ数値も折り返し、それでも足りなければ列を紙幅に等分する
 */
function fitDataTables(root: HTMLElement): void {
  root.querySelectorAll<HTMLElement>("[data-data-table-print]").forEach((box) => {
    const table = box.querySelector<HTMLElement>("table");
    const overflowing = () => box.scrollWidth > box.clientWidth + 1;
    if (!table || box.clientWidth === 0 || !overflowing()) return;
    // WebKit は幅 100% のまま縮めると収まらないので、中身の幅にしてから縮める
    table.style.width = "auto";
    const zoom = Math.max(82, Math.floor((box.clientWidth / box.scrollWidth) * 100));
    table.style.zoom = String(zoom / 100);
    if (!overflowing()) return;
    box.setAttribute("data-tight", "");
    if (!overflowing()) return;
    table.style.width = "100%";
    table.style.tableLayout = "fixed";
  });
}

/**
 * 紙面に収まらない要素を整える。
 *
 * ここだけは実測が要る。印刷ルートは画面外に置いてあるがレイアウトは計算されて
 * いて、幅も印刷時と同じ（app.css で用紙のコンテンツ幅に固定してある）ので、
 * ここで測った値はそのまま印刷結果に対応する。
 */
function fitContentToPage(root: HTMLElement): void {
  // 改ページの泣き別れ制御。
  // - 図の類（チャート・画像・数式・計算・カラム行）: ページに収まる高さなら常に回避
  // - 表: 丸ごとは送らず、行の間で分かれる（1 つの行は分けない。app.css）。
  //   丸ごと送ると前のページに大きな空きができる。区切りを選びたいときは改ページのブロックで
  // ページの本文の高さは A4 縦 297mm - 余白 15mm × 2 = 267mm（paper-layout.ts。目安の線と同じ値）
  const PAGE_CONTENT_PX = PRINT_PAGE_CONTENT_HEIGHT_PX;
  const avoidBreak = (el: HTMLElement) => {
    el.style.breakInside = "avoid";
    el.style.pageBreakInside = "avoid";
  };
  root.querySelectorAll<HTMLElement>(AVOID_BREAK_SELECTOR).forEach((el) => {
    if (el.getBoundingClientRect().height <= PAGE_CONTENT_PX) avoidBreak(el);
  });

  shrinkCalcBlocksToFit(root);
}

/**
 * ノートを印刷する（ユーザーはプレビューから PDF 保存を選べる）。
 *
 * 印刷ダイアログが閉じるまで待ってから解決する。ダイアログの表示中は
 * 呼び出し側でボタンを無効化できるようにするため。
 */
export async function printNote(options: {
  title: string;
  /** 題の下に出すノートの日付の 1 行（書き出した時刻ではない） */
  dateLine?: string;
  editorElement: HTMLElement;
  provDoc: ProvJsonLd | null;
  /** 計画ノートの工程グラフ（右パネルの「工程」と同じもの）。描けるときはステップの図より優先して出す */
  planFlowGraph?: FlowGraphData | null;
  labels?: Map<string, string>;
  /** ノートの紙の種類。"a4" のときは本文を 170mm にする（app.css の data-paper="a4"）。標準は 180mm */
  paperSize?: PaperSize;
  /** 画像の注釈（blockId → 注釈）。複製の画像ブロックに同じ大きさで重ねる。読み込みは必ず消毒する */
  imageAnnotations?: Record<string, unknown>;
  /** 印刷パネルを開く直前に呼ぶ。準備中の表示を畳むためのフック。 */
  onReady?: () => void;
  /**
   * 組んだ印刷の木を、紙面の調整（fitContentToPage）のあとで手直しする（印刷パネルを開く前）。
   * editorClone は木の中の本文。改ページの目安と同じ送り方を付けるのに使う（paper-mode の applyPrintPageBreaks）
   */
  beforePrint?: (root: HTMLElement, editorClone: HTMLElement) => void;
}): Promise<void> {
  const { title, dateLine, editorElement, provDoc, planFlowGraph, labels, paperSize, imageAnnotations, onReady, beforePrint } = options;

  // 前回の残骸が居たら消す（印刷が中断された場合など）
  document.getElementById(PRINT_ROOT_ID)?.remove();

  const root = document.createElement("div");
  root.id = PRINT_ROOT_ID;
  if (paperSize === "a4") root.dataset.paper = "a4";
  root.appendChild(buildHeader(title, labels, dateLine));
  const editorClone = cloneEditorContent(editorElement);
  // 画面では本文の外の層が描いている画像の注釈を、複製の画像に重ねる
  overlayImageAnnotations(editorElement, editorClone, imageAnnotations);
  root.appendChild(editorClone);

  // ステップのあるノートは、画面の「ステップ」パネルと同じ構造の工程の図（SVG）を
  // 独立した 1 ページに出す。計画ノートは右パネルの「工程」と同じ工程グラフを優先する。
  // どちらも描けなかったときは従来の PROV グラフ（PNG）。
  // 線が 1 本も無いノート（つながりを作っていない計画）も従来のまま: 箱が横一列に並ぶだけで
  // 図にならず、紙を 1 ページ増やすだけになる
  let flowSvg: SVGSVGElement | null = null;
  let flowKind: PrintFlowKind = "steps";
  // 箱が多すぎる図は 1 ページに収めると読めず、配置にも時間がかかるので従来のまま。
  // 工程グラフが描けなかったとき（配置の失敗など）は、ステップの図を試してから来歴のグラフの画像に落とす
  const stepsFlow = () => (provDoc ? provDocToFlowGraph(provDoc) : null);
  const printableProv = provDoc ? withoutCalculations(provDoc) : null;
  for (const plan of [planFlowGraph, null]) {
    try {
      const chosen = choosePrintFlow(plan, stepsFlow);
      if (chosen) {
        flowSvg = await buildPrintFlowSvg(chosen.graph);
        flowKind = chosen.kind;
      }
    } catch {
      flowSvg = null;
    }
    if (flowSvg || !plan) break;
  }
  if (flowSvg) {
    const section = document.createElement("section");
    section.className = "graphium-print-flow";
    const heading = document.createElement("h2");
    heading.textContent = t(flowKind === "plan" ? "print.planFlowHeading" : "print.flowHeading");
    section.appendChild(heading);
    section.appendChild(flowSvg);
    root.appendChild(section);
  } else if (printableProv && printableProv["@graph"].length > 0) {
    // PROV グラフ（画像なので印刷でもそのまま出る）。計算の来歴は、ステップの図と同じく
    // 印刷の図には入れない（計算だけのノートに来歴グラフのページを増やさない）
    const pngDataUrl = await renderProvGraphToPng(printableProv);
    if (pngDataUrl) {
      const section = document.createElement("section");
      section.className = "graphium-print-prov";
      const heading = document.createElement("h2");
      heading.textContent = "Provenance Graph";
      section.appendChild(heading);
      const img = document.createElement("img");
      img.src = pngDataUrl;
      section.appendChild(img);
      root.appendChild(section);
    }
  }

  document.body.appendChild(root);

  try {
    // 画像（PROV グラフや本文の画像）の読み込みを待つ。未読込のまま印刷すると
    // 空枠のまま紙に乗る。
    await waitForImages(root);
    fitContentToPage(root);
    beforePrint?.(root, editorClone);
    // ブラウザに印刷レイアウトを組ませてからダイアログを出す
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    onReady?.();
    await printAndWait(printJobName(title));
  } finally {
    // デスクトップはパネルを閉じた合図が返ってこないので、ここで消すと印刷の
    // 途中で中身を抜くことになりかねない。ツリーは画面外（app.css で
    // left: -100000px）に置いてあり、次に印刷するとき冒頭で捨てられるので残す。
    if (!isTauri()) root.remove();
  }
}

/** ルート内の画像がすべて読み終わる（か失敗する）まで待つ */
export async function waitForImages(root: HTMLElement): Promise<void> {
  const images = [...root.querySelectorAll("img")].filter((img) => !img.complete);
  if (images.length === 0) return;
  await Promise.all(
    images.map(
      (img) =>
        new Promise<void>((resolve) => {
          img.addEventListener("load", () => resolve(), { once: true });
          img.addEventListener("error", () => resolve(), { once: true });
        }),
    ),
  );
}

/**
 * 「PDF として保存」で最初に入るファイル名（拡張子なし）。題が空なら null（既定の名前のまま）。
 *
 * 印刷パネルはページの題（デスクトップの macOS では印刷ジョブの名前）をファイル名の初期値に
 * 使う。何もしないとアプリの題（"Graphium …"）が入るので、ノートの題を渡す。
 * Word・Markdown の書き出しと同じ整え方にして、同じノートは同じ名前で並ぶようにする。
 */
export function printJobName(title: string): string | null {
  if (title.trim().length === 0) return null;
  return sanitizeFilename(title);
}

/** 印刷の間だけ差し替えたページの題の、元の値（差し替えていなければ null） */
let titleBeforePrint: string | null = null;

/** ページの題を印刷ジョブの名前に差し替える。続けて印刷しても元の題を見失わない */
function swapDocumentTitle(jobName: string): void {
  if (titleBeforePrint === null) titleBeforePrint = document.title;
  document.title = jobName;
}

/** 差し替えたページの題を元に戻す */
function restoreDocumentTitle(): void {
  if (titleBeforePrint === null) return;
  document.title = titleBeforePrint;
  titleBeforePrint = null;
}

/**
 * 印刷ダイアログを出し、閉じられるまで待つ。
 *
 * afterprint は WebKit 系で発火しないことがあるため、印刷用メディアクエリの
 * 変化も併せて見る。どちらも来ない環境のために最後の保険も置く。
 *
 * jobName を渡すと、「PDF として保存」のファイル名の初期値になる。
 */
export function printAndWait(jobName?: string | null): Promise<void> {
  // デスクトップは Rust 側にパネルを開かせる（下の openDesktopPrintPanel 参照）。
  // 閉じた合図は返ってこないので、開いた時点で完了とみなす。ここで待ち続けると
  // 「準備中」の表示が保険のタイマーまで残ってしまう。
  if (isTauri()) return openDesktopPrintPanel(jobName ?? null);

  return new Promise<void>((resolve) => {
    let settled = false;
    const mql = window.matchMedia?.("print");

    const finish = () => {
      if (settled) return;
      settled = true;
      window.removeEventListener("afterprint", finish);
      mql?.removeEventListener?.("change", onMediaChange);
      clearTimeout(timer);
      restoreDocumentTitle();
      resolve();
    };
    const onMediaChange = (e: MediaQueryListEvent) => {
      if (!e.matches) finish();
    };

    window.addEventListener("afterprint", finish);
    mql?.addEventListener?.("change", onMediaChange);
    // ダイアログを開いたまま放置された場合に、ボタンが永久に無効化されないようにする
    const timer = setTimeout(finish, 120_000);

    // ブラウザは印刷を始めた時点のページの題をファイル名の初期値にする
    if (jobName) swapDocumentTitle(jobName);
    window.print();
  });
}

/**
 * デスクトップの印刷パネルを Rust 側から開く。
 *
 * macOS の WKWebView は JS の `window.print()` を握り潰すため、フロントからは
 * パネルを開けない（Web と Windows では開ける）。Rust の `print_webview` が
 * プラットフォームごとの経路に振り分ける。
 */
async function openDesktopPrintPanel(jobName: string | null): Promise<void> {
  // macOS は Rust が印刷ジョブの名前として渡す。Windows（WebView2）は window.print() なので、
  // ブラウザと同じくページの題を差し替え、閉じた合図（afterprint）で戻す。合図が来なくても、
  // 次の印刷は覚えている元の題から差し替え直すので、元の題は失われない（デスクトップの
  // ウィンドウの題は document.title と連動しないので、見た目も変わらない）
  if (jobName && !isMacWebView()) {
    swapDocumentTitle(jobName);
    window.addEventListener("afterprint", restoreDocumentTitle, { once: true });
  }
  await invoke("print_webview", { jobName });
}

/** macOS の WebView か（印刷ジョブの名前を Rust が渡す側） */
function isMacWebView(): boolean {
  return /Macintosh|Mac OS X/.test(navigator.userAgent);
}
