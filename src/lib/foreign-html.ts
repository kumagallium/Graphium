// 外から来た HTML（印の無い貼り付け・ドロップ）を、解析に渡せる形にする。
//
// data-* 属性は信じない（すべて外す）。ただし数式と図は、描画結果や書き出しの形に中身の文字が
// 残っているので、その文字だけを読み戻し、数式・図の印をこちらで組み立て直す。
// 型や構造を相手の data-* で決めることはしない。唯一の読み取りは、annotation の無い数式の
// data-latex（数式の文字としてだけ使う。fallbackLatex）。
// 前提: 解析した結果は、呼び出し側が型を絞る（markdown-block-allowlist.ts）。

import { removeDataAttributes } from "./clipboard-trust";

/** 1 式として読み戻す LaTeX の長さの上限（超えたら元の形のままにする） */
export const FOREIGN_LATEX_MAX = 20_000;

/** 貼る先のエディタが持っている型（持っていない型の印は作らない） */
export type ForeignHtmlSupport = { math: boolean; inlineMath: boolean; diagram: boolean };

/** intoCell: 行き先が表のセル。セルにはブロックを置けないので、数式ブロックと図は作らない */
export function foreignHtmlSupportOf(editor: any, intoCell = false): ForeignHtmlSupport {
  return {
    math: !intoCell && !!editor?.schema?.blockSchema?.math,
    inlineMath: !!editor?.schema?.inlineContentSchema?.inlineMath,
    diagram: !intoCell && !!editor?.schema?.blockSchema?.diagram,
  };
}

// この中にはブロックを置けない（置くと解析で中身が落ちる）
const INLINE_ONLY = "a, td, th, li, h1, h2, h3, h4, h5, h6, blockquote, summary, caption, figcaption, dt, button, label";

const TEX_ANNOTATION = 'annotation[encoding="application/x-tex"]';

// data-latex を読んでよい要素。KaTeX の描画結果を包む要素と、数式ブロック・文中の数式の要素
const LATEX_HOLDER = [
  ".katex[data-latex]",
  ".katex-display[data-latex]",
  '[data-content-type="math"][data-latex]',
  '[data-inline-content-type="inlineMath"][data-latex]',
].join(", ");

type Rebuild = { target: Element; replacement: Node };

function marker(doc: Document, tag: "div" | "span", attributes: Record<string, string>): Element {
  const el = doc.createElement(tag);
  for (const [name, value] of Object.entries(attributes)) el.setAttribute(name, value);
  return el;
}

/** 要素の中身の要約（子の要約から組み立てる） */
type Shape = {
  /** 子孫の math の数 */
  maths: number;
  /** 子孫の span.katex-html（KaTeX の見た目の側）の数 */
  htmls: number;
  /** 子孫の TeX の annotation の数と、文書の順で最初のもの */
  annotations: number;
  annotation: Element | null;
  /** 子孫に display="block" の math がある */
  displayMath: boolean;
  /** math と span.katex-html を除くと、文字の無い span だけが残る（KaTeX の出力の形） */
  onlyWrappers: boolean;
};

/** 読み戻しの 1 回分で使い回す、要約と annotation の文字 */
type MathMemo = { shapes: Map<Element, Shape>; texts: Map<Element, string> };

function summarize(el: Element, shapes: Map<Element, Shape>): Shape {
  const shape: Shape = { maths: 0, htmls: 0, annotations: 0, annotation: null, displayMath: false, onlyWrappers: true };
  for (let node = el.firstChild; node; node = node.nextSibling) {
    if (node.nodeType === 3 && node.textContent?.trim()) shape.onlyWrappers = false;
    if (node.nodeType !== 1) continue;
    const child = node as Element;
    const inner = shapes.get(child)!;
    const isMath = child.localName === "math";
    const isHtml = child.matches("span.katex-html");
    const isAnnotation = child.matches(TEX_ANNOTATION);
    shape.maths += inner.maths + (isMath ? 1 : 0);
    shape.htmls += inner.htmls + (isHtml ? 1 : 0);
    shape.annotations += inner.annotations + (isAnnotation ? 1 : 0);
    shape.annotation ??= isAnnotation ? child : inner.annotation;
    shape.displayMath ||= inner.displayMath || (isMath && child.getAttribute("display") === "block");
    // Chromium がコピーの末尾に足す改行は中身に数えない（MathML の中に入ると、解析で外へ出る）
    if (isMath || isHtml || child.matches("br.Apple-interchange-newline")) continue;
    if (child.localName !== "span" || !inner.onlyWrappers) shape.onlyWrappers = false;
  }
  return shape;
}

/**
 * 要素の要約。子孫も 1 回の走査でまとめて求めて覚える。入れ子の数式の要素を内側で数え直さないので、
 * 全体の時間は要素の数に比例する（複製も再帰もしない）
 */
function shapeOf(root: Element, shapes: Map<Element, Shape>): Shape {
  const stack: Element[] = shapes.has(root) ? [] : [root];
  while (stack.length) {
    const el = stack[stack.length - 1];
    let waiting = false;
    for (let child = el.firstElementChild; child; child = child.nextElementSibling) {
      if (shapes.has(child)) continue;
      stack.push(child);
      waiting = true;
    }
    if (waiting) continue;
    stack.pop();
    shapes.set(el, summarize(el, shapes));
  }
  return shapes.get(root)!;
}

/**
 * 中身が数式 1 つ分か。KaTeX の 1 式は math と katex-html が 1 つずつまで。数式の上から選び始めた
 * コピーは、前にある MathML の側を含まないので、katex-html だけの形も 1 式と数える
 */
function isOneFormula(shape: Shape): boolean {
  return shape.maths <= 1 && shape.htmls <= 1 && shape.maths + shape.htmls > 0;
}

/**
 * annotation の無い数式の LaTeX を、包んでいる要素の data-latex から「文字」として読む。
 * ブラウザのコピーは表示されない annotation を落とすため。値は組み立てる数式の印の中身にしか
 * 使わない。数式を 2 つ以上包む要素の値は、どの式のものか決まらないので使わない
 */
function fallbackLatex(el: Element, memo: MathMemo): string {
  const holder = el.closest(LATEX_HOLDER);
  if (!holder || !isOneFormula(shapeOf(holder, memo.shapes))) return "";
  return holder.getAttribute("data-latex")?.trim() ?? "";
}

function annotationText(annotation: Element, memo: MathMemo): string {
  let text = memo.texts.get(annotation);
  if (text === undefined) {
    text = annotation.textContent?.trim() ?? "";
    memo.texts.set(annotation, text);
  }
  return text;
}

/** 数式の描画結果（KaTeX・MathML）から、LaTeX の文字を読んで作り直す形を決める */
function rebuildMath(doc: Document, el: Element, support: ForeignHtmlSupport, memo: MathMemo): Node | null {
  const shape = shapeOf(el, memo.shapes);
  const bare = el.localName === "math";
  // 中身が数式 1 つだけの要素に限る。ほかの中身があるものを丸ごと置き換えると、その分が消える
  if (bare ? shape.annotations !== 1 : !isOneFormula(shape) || !shape.onlyWrappers) return null;
  if (el.closest("pre, code")) return null;
  const latex = shape.annotation ? annotationText(shape.annotation, memo) : fallbackLatex(el, memo);
  if (!latex || latex.length > FOREIGN_LATEX_MAX) return null;
  const display = el.matches('.katex-display, math[display="block"]') || shape.displayMath;
  // リンクの中には数式の要素を置けない（ノートが開けなくなる）ので、元の書き方の文字にする
  if (el.closest("a")) return doc.createTextNode(display ? `$$ ${latex} $$` : `$${latex}$`);
  if (display && support.math && !el.closest(INLINE_ONLY)) {
    return marker(doc, "div", { "data-content-type": "math", "data-latex": latex });
  }
  if (!support.inlineMath) return null;
  return marker(doc, "span", { "data-inline-content-type": "inlineMath", "data-latex": latex });
}

/** `<pre><code class="language-mermaid">` の形は、図にする */
function rebuildDiagram(doc: Document, pre: Element, support: ForeignHtmlSupport): Node | null {
  if (!support.diagram || pre.closest(INLINE_ONLY)) return null;
  const code = pre.firstElementChild;
  if (!code || pre.children.length !== 1 || !code.matches("code.language-mermaid")) return null;
  // code の外に文字があるなら、落とさないようにコードのままにする
  if ((pre.textContent ?? "").trim() !== (code.textContent ?? "").trim()) return null;
  const copy = code.cloneNode(true) as Element;
  for (const br of Array.from(copy.querySelectorAll("br"))) br.replaceWith("\n");
  const source = (copy.textContent ?? "").replace(/\n$/, "");
  if (!source.trim()) return null;
  return marker(doc, "div", { "data-content-type": "diagram", "data-source": source });
}

/** こちらで組み立てた数式・図の印の形か（marker が作る属性だけを持ち、中身が無い） */
function isRebuiltMarker(el: Element): boolean {
  if (el.attributes.length !== 2 || el.firstChild) return false;
  if (el.localName === "div") {
    const type = el.getAttribute("data-content-type");
    return (type === "math" && el.hasAttribute("data-latex")) || (type === "diagram" && el.hasAttribute("data-source"));
  }
  return (
    el.localName === "span" &&
    el.getAttribute("data-inline-content-type") === "inlineMath" &&
    el.hasAttribute("data-latex")
  );
}

/**
 * 解析に渡す直前の木から、こちらで組み立てた数式・図の印のほかの data-* を外す。
 * sanitizeForeignHtml が返した文字列は、エディタがもう一度解析する。解析し直すと構造が変わる HTML では、
 * 文字列の段で外したはずの要素と属性が戻るので、エディタが読む木そのものでも外す
 */
export function removeForeignDataAttributes(root: ParentNode): void {
  for (const el of Array.from(root.querySelectorAll("*"))) {
    if (isRebuiltMarker(el)) continue;
    for (const { name } of Array.from(el.attributes)) {
      if (name.startsWith("data-")) el.removeAttribute(name);
    }
  }
}

/**
 * 外から来た HTML の data-* 属性をすべて外し、数式と図を読み戻した形にする。
 * 解析は読み込みもスクリプトも起こさない別の文書で行う。
 */
export function sanitizeForeignHtml(html: string, support: ForeignHtmlSupport): string {
  const doc = new DOMParser().parseFromString(html, "text/html");
  // 取り出しは data-* を外す前、差し替えは外した後（作った印が一緒に外れないように）
  const rebuilds: Rebuild[] = [];
  const taken = new Set<Element>();
  const memo: MathMemo = { shapes: new Map(), texts: new Map() };
  for (const el of Array.from(doc.body.querySelectorAll(".katex-display, .katex, math, pre"))) {
    let inside = false;
    for (let p = el.parentElement; p && !inside; p = p.parentElement) inside = taken.has(p);
    if (inside) continue;
    const replacement = el.localName === "pre" ? rebuildDiagram(doc, el, support) : rebuildMath(doc, el, support, memo);
    if (!replacement) continue;
    taken.add(el);
    rebuilds.push({ target: el, replacement });
  }
  removeDataAttributes(doc.body);
  for (const { target, replacement } of rebuilds) target.replaceWith(replacement);
  return doc.body.innerHTML;
}
