// 長い資料から、質問に関係する箇所を選ぶ
import { describe, expect, it } from "vitest";

import { formatCitedDocument } from "./cited-document-context";
import { passageQueryOf, selectPassages } from "./select-passages";

/** 番号つきの当たり障りのない段落で埋めた、長い資料 */
function longDoc(paragraphs: number, at: Record<number, string> = {}): string {
  return Array.from({ length: paragraphs }, (_, i) =>
    at[i] ?? `段落${i}。この段落では、生地の一般的な扱いについて淡々と述べる。特に変わったことは書かれていない。`.repeat(3),
  ).join("\n");
}

describe("selectPassages", () => {
  it("予算に収まる資料は、そのまま返す", () => {
    expect(selectPassages("短い資料です。", "何？", 1000)).toEqual({ text: "短い資料です。", usedChars: 7 });
  });

  it("後ろに書いてあることも、質問の語があれば選ぶ。冒頭も必ず入る", () => {
    const answer = "ライ麦粉の配合は、全体の 37% とした。";
    const doc = `題: パンの研究\n${longDoc(400, { 380: answer })}`;
    const { text, usedChars } = selectPassages(doc, "ライ麦粉はどのくらい入れた？", 8000);
    expect(doc.indexOf(answer)).toBeGreaterThan(8000);
    expect(text).toContain(answer);
    expect(text.startsWith("題: パンの研究")).toBe(true);
    expect(text.length).toBeLessThanOrEqual(8000);
    expect(usedChars).toBeLessThanOrEqual(8000);
  });

  it("手がかりの語が無い質問では、資料の前半・中ほど・終わり近くから入る", () => {
    const doc = Array.from({ length: 3000 }, (_, i) => `<${i}> lorem ipsum dolor sit amet`).join("\n");
    const { text } = selectPassages(doc, "要約して", 8000);
    const seen = [...text.matchAll(/<(\d+)>/g)].map((m) => Number(m[1]));
    for (const [from, to] of [[0, 600], [600, 1200], [1200, 1800], [1800, 2400], [2400, 3000]]) {
      expect(seen.some((n) => n >= from && n < to)).toBe(true);
    }
    // 資料の順のまま並ぶ
    expect(seen).toEqual([...seen].sort((a, b) => a - b));
  });

  it("飛ばした所には印が入り、渡した部分は原文のまま", () => {
    const doc = longDoc(400, { 300: "二次発酵は 32 ℃ で 50 分。" });
    const { text } = selectPassages(doc, "二次発酵の温度", 6000);
    expect(text).toMatch(/…（中略・全体の \d+% あたり）…/);
    expect(text.endsWith("…（以下省略）")).toBe(true);
    const body = text.replace(/\n…（以下省略）$/, "");
    for (const part of body.split(/\n…（中略・全体の \d+% あたり）…\n/)) expect(doc).toContain(part);
  });

  it("シートの途中から渡すときは、そのシートの見出しを付ける", () => {
    const sheets = Array.from({ length: 8 }, (_, s) =>
      [`--- 試作${s} ---`, ...Array.from({ length: 300 }, (_, r) => `${s}-${r},粉,水,塩`)].join("\n"),
    ).join("\n\n");
    const { text } = selectPassages(sheets, "6-250 の行は？", 8000);
    expect(text).toContain("6-250,");
    // どの行も、直前に見える見出しが自分のシートになっている
    let current = "";
    for (const line of text.split("\n")) {
      const head = line.match(/^--- 試作(\d) ---$/);
      if (head) current = head[1];
      const row = line.match(/^(\d)-\d+,/);
      if (row) expect(row[1]).toBe(current);
    }
    expect(text.length).toBeLessThanOrEqual(8000);
  });

  it("長い文章を貼った質問でも、大きな表で長く止まらない", () => {
    const doc = Array.from({ length: 100_000 }, (_, i) => `${i},sample-${i % 97},${i % 1000},ok`).join("\n");
    const pasted = Array.from({ length: 600 }, (_, i) => `言葉${i} word${i}`).join(" ");
    const started = performance.now();
    selectPassages(doc, pasted, 20_000);
    // 上限が無いと、語の数に比例して何十秒もかかる。混んだ CI でも通る、緩い線で見る
    expect(performance.now() - started).toBeLessThan(10_000);
  }, 30_000);

  it("空の質問・切れ目の無い文字列・小さな予算でも、予算を超えない", () => {
    const solid = "𠮷".repeat(20_000);
    for (const budget of [0, 1, 10, 1001, 1599, 1600, 5000]) {
      const { text } = selectPassages(solid, "", budget);
      // 絵文字や追加漢字を半分に割らない
      expect(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/.test(text)).toBe(false);
      expect(text.length).toBeLessThanOrEqual(budget);
    }
  });
});

describe("passageQueryOf", () => {
  it("続きの質問には、1 つ前の自分の質問を足す", () => {
    const q = passageQueryOf("それはなぜ？", [
      { role: "user", content: "発酵の温度は？" },
      { role: "assistant", content: "32 ℃ です" },
    ]);
    expect(q).toContain("それはなぜ？");
    expect(q).toContain("発酵の温度は？");
    expect(q).not.toContain("32 ℃");
  });

  it("引用を足し、添付の印は外す。長い質問は両端を残す", () => {
    const q = passageQueryOf(
      `はじめ${"あ".repeat(3000)}おわり`,
      [{ role: "user", content: "配合は？\n\n📎 原稿.docx", attachments: [{}] }],
      "引用した一節",
    );
    for (const part of ["はじめ", "おわり", "引用した一節", "配合は？"]) expect(q).toContain(part);
    expect(q).not.toContain("原稿.docx");
    expect(q.length).toBeLessThanOrEqual(1000);
  });
});

describe("formatCitedDocument（質問つき）", () => {
  const parts = { title: "T", mediumLabel: "PDF", memos: [], knowledge: [] };

  it("入りきらない原文は選んで渡し、抜粋であることと全文の長さを伝える", () => {
    const answer = "焼成は 230 ℃ で 25 分。";
    const fullText = longDoc(400, { 390: answer });
    const md = formatCitedDocument({ ...parts, fullText }, 8000, "notes", "焼成の温度と時間は？");
    expect(md).toContain(answer);
    expect(md).toContain("### 原文（抜粋）");
    expect(md).toContain(`全文 ${fullText.length} 字`);
  });

  it("収まる原文は、これまでと同じ形で渡す", () => {
    const fullText = "焼成は 230 ℃。";
    expect(formatCitedDocument({ ...parts, fullText }, 8000, "notes", "温度は？")).toBe(
      formatCitedDocument({ ...parts, fullText }, 8000, "notes"),
    );
  });
});
