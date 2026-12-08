// @vitest-environment jsdom
// 空のステップの案内（app.css の規則）が効く条件のテスト。
// 実 CSS からセレクタを取り出し、BlockNote 相当の DOM に対して matches で判定する。
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { stepToMarkdown } from "./to-markdown";
import { t } from "../../i18n";

const css = readFileSync(resolve(__dirname, "../../app.css"), "utf8");
const rule = css.match(/(\.bn-editor\[contenteditable="true"\][\s\S]*?)::after\s*\{([^}]*)\}/);
const selector = rule![1].replace(/\s+/g, " ").trim();

const para = (empty: boolean) =>
  `<div class="bn-block-outer"><div class="bn-block"><div class="bn-block-content" data-content-type="paragraph"><p class="bn-inline-content">${
    empty ? '<br class="ProseMirror-trailingBreak">' : "書いた"
  }</p></div></div></div>`;

function build(opts: { editable?: boolean; inStep?: boolean; paragraphs?: boolean[] }) {
  const { editable = true, inStep = true, paragraphs = [true] } = opts;
  const group = `<div class="bn-block-group">${paragraphs.map(para).join("")}</div>`;
  const body = inStep
    ? `<div class="bn-block-outer"><div class="bn-block"><div class="react-renderer node-step"></div>${group}</div></div>`
    : `<div class="bn-block-outer"><div class="bn-block"><div class="bn-block-content" data-content-type="heading"></div>${group}</div></div>`;
  document.body.innerHTML = `<div class="bn-editor" contenteditable="${editable}">${body}</div>`;
  return document.querySelectorAll(".bn-block-content[data-content-type='paragraph']");
}
const hit = (els: NodeListOf<Element>) => [...els].map((e) => e.matches(selector));

describe("空のステップの案内", () => {
  it("規則を CSS から取り出せる（content は i18n 由来の変数）", () => {
    expect(rule![2]).toContain("var(--gph-step-hint");
  });
  it("ステップの中の空の段落 1 つだけ → 付く", () => {
    expect(hit(build({}))).toEqual([true]);
  });
  it("書き始めたら付かない", () => {
    expect(hit(build({ paragraphs: [false] }))).toEqual([false]);
  });
  it("段落が 2 つ以上 → 付かない", () => {
    expect(hit(build({ paragraphs: [true, true] }))).toEqual([false, false]);
  });
  it("ステップの外の空の段落 → 付かない", () => {
    expect(hit(build({ inStep: false }))).toEqual([false]);
  });
  it("読み取り専用 → 付かない", () => {
    expect(hit(build({ editable: false }))).toEqual([false]);
  });
});

describe("案内文は表示だけ", () => {
  it("3 言語に文言がある", () => {
    expect(t("step.emptyHint")).not.toBe("step.emptyHint");
  });
  it("Markdown 書き出しに案内文は入らない（変換は中身だけを使う）", () => {
    const out = stepToMarkdown({} as any, { inlines: [], children: [] } as any) as any;
    expect(JSON.stringify(out)).not.toContain(t("step.emptyHint"));
  });
});
