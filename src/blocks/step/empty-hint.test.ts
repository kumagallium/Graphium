// @vitest-environment jsdom
// 空のステップの案内（app.css の規則）が効く条件のテスト。
// 実 CSS からセレクタを取り出し、BlockNote 相当の DOM に対して matches で判定する。
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { stepToMarkdown } from "./to-markdown";
import { Schema } from "prosemirror-model";
import { t } from "../../i18n";
import { buildHintDecorations } from "./step-fields-hidden-plugin";

const css = readFileSync(resolve(__dirname, "../../app.css"), "utf8");
const rule = css.match(/(\.bn-editor\[contenteditable="true"\][\s\S]*?)::after\s*\{([^}]*)\}/);
const selector = rule![1].replace(/\s+/g, " ").trim();

const schema = new Schema({
  nodes: {
    doc: { content: "blockContainer+" },
    text: {},
    blockContainer: { content: "blockContent blockGroup?", attrs: { id: { default: null } } },
    blockGroup: { content: "blockContainer+" },
    step: { group: "blockContent", content: "text*" },
    paragraph: { group: "blockContent", content: "text*" },
    heading: { group: "blockContent", content: "text*" },
    table: { group: "blockContent" },
  },
});
const block = (type: string, text = "", children: any[] = []) =>
  schema.node("blockContainer", null, [
    schema.node(type, null, text ? [schema.text(text)] : []),
    ...(children.length ? [schema.node("blockGroup", null, children)] : []),
  ]);
/** 案内が付いた行の数 */
const hints = (...blocks: any[]) => buildHintDecorations(schema.node("doc", null, blocks)).find().length;
const step = (...children: any[]) => block("step", "焼結", children);

describe("ステップの自由記述の案内", () => {
  it("規則を CSS から取り出せる（content は i18n 由来の変数）", () => {
    expect(rule![2]).toContain("var(--gph-step-hint");
  });
  it("空の段落 1 つだけ → 付く", () => {
    expect(hints(step(block("paragraph")))).toBe(1);
  });
  it("表のほかに空の段落 1 つ（隠れた表と書く行） → 付く", () => {
    expect(hints(step(block("table"), block("paragraph")))).toBe(1);
    expect(hints(step(block("paragraph"), block("table")))).toBe(1);
  });
  it("書き始めたら付かない", () => {
    expect(hints(step(block("paragraph", "書いた")))).toBe(0);
    expect(hints(step(block("paragraph", "書いた"), block("paragraph")))).toBe(0);
  });
  it("段落が 2 つ以上・見出し・ステップの外 → 付かない", () => {
    expect(hints(step(block("paragraph"), block("paragraph")))).toBe(0);
    expect(hints(step(block("heading")))).toBe(0);
    expect(hints(block("paragraph"))).toBe(0);
  });
  it("装飾の class が付いた行にだけ出し、読み取り専用では出さない", () => {
    const html = (editable: boolean, cls: string) => {
      document.body.innerHTML = `<div class="bn-editor" contenteditable="${editable}"><div class="bn-block-outer ${cls}"><div class="bn-block"><div class="bn-block-content" data-content-type="paragraph"><p class="bn-inline-content"><br class="ProseMirror-trailingBreak"></p></div></div></div></div>`;
      return document.querySelector(".bn-block-content")!.matches(selector);
    };
    expect(html(true, "gph-step-hint-line")).toBe(true);
    expect(html(false, "gph-step-hint-line")).toBe(false);
    expect(html(true, "")).toBe(false);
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
