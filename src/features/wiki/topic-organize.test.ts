import { describe, expect, it } from "vitest";
import {
  appendTopicLines,
  organizeExtractedPages,
  type OrganizeAsk,
  type OrganizePage,
} from "./topic-organize";

const cite = (quote: string) => `[[source:note-1|${quote}]]`;
const line = (text: string, quote = `${text}の根拠になる一節`) => `${text}${cite(quote)}`;
const many = (n: number, prefix = "事実") => Array.from({ length: n }, (_, i) => line(`${prefix}その${i + 1}番`));
const page = (lines: string[], extra: Partial<OrganizePage> = {}): OrganizePage =>
  ({ id: "p1", title: "ページ", body: lines.join("\n"), isMain: false, ...extra });

const unitsOf = (body: string) => body.split("\n").filter((l) => l.includes("[[source:")).sort();
const ids = (n: number) => Array.from({ length: n }, (_, i) => i + 1);

/** 決まった答えを返す偽物。並びは逆順にする */
const fake: OrganizeAsk = async (step, { sentences, headings }) => {
  const n = sentences.length;
  switch (step) {
    case "dependent": return { dependent: [] };
    case "keep": return { keep: [] };
    case "small": return { sections: [{ heading: "概要", ids: ids(n).reverse() }], duplicates: [] };
    case "outline": return { headings: ["前半", "後半"] };
    case "assign": return { assign: ids(n).map((i) => (i % (headings!.length + 1))) };
    case "order": return { ids: ids(n).reverse(), duplicates: [] };
  }
};

const run = async (pages: OrganizePage[], ask: OrganizeAsk = fake) =>
  organizeExtractedPages(pages, { language: "ja", ask });

describe("organizeExtractedPages", () => {
  it.each([10, 130])("%i 行でも 1 行も失わず、並べ替える", async (n) => {
    const lines = many(n);
    const { bodies, stats } = await run([page(lines)]);
    expect(unitsOf(bodies.get("p1")!)).toEqual([...lines].sort());
    expect(bodies.get("p1")).not.toBe(lines.join("\n"));
    expect(bodies.get("p1")).toMatch(/^## /);
    expect(stats.reverted).toBe(0);
  });

  it("重複は落とす。落とす文にだけある数値があれば落とさない", async () => {
    const lines = [line("効率は高い", "同じ根拠の一節である"), line("効率は高いと言える"), line("効率は 26.7% である"), line("その他の事実である")];
    const ask: OrganizeAsk = async (step, p) =>
      step === "small"
        ? { sections: [{ heading: "性能", ids: [1, 4] }], duplicates: [[1, 2, 3]] }
        : fake(step, p);
    const { bodies, stats } = await run([page(lines)], ask);
    expect(unitsOf(bodies.get("p1")!)).toEqual([lines[0], lines[2], lines[3]].sort());
    expect(stats).toMatchObject({ dropped: 1, guarded: 1 });
  });

  it("AI が全部失敗しても本文は壊れず、元の順のまま", async () => {
    const body = `## 定義\n${many(3).join("\n")}\n\n## 要点\n${many(70, "要点").join("\n")}`;
    const { bodies } = await run([{ id: "p1", title: "ページ", body, isMain: false }], async () => null);
    expect(bodies.get("p1")).toBe(body);
  });

  it("主題のページからは、まったく同じ行が別のページにあるときだけ外す", async () => {
    const shared = many(10, "共通");
    const sameQuoteOnly = line("主題だけの言い方", "共有する根拠の一節である");
    const other = line("別の言い方", "共有する根拠の一節である");
    const main = page([...shared, sameQuoteOnly, ...many(25)], { id: "main", title: "主題", isMain: true });
    const sub = page([...shared, other], { id: "sub", title: "個別" });
    const { bodies, stats } = await run([main, sub]);
    const after = bodies.get("main")!;
    expect(stats.moved).toBe(10);
    for (const l of shared) expect(after).not.toContain(l);
    expect(after).toContain(sameQuoteOnly);
    expect(unitsOf(bodies.get("sub")!)).toEqual([...shared, other].sort());
  });

  it("特別な節は末尾に元のまま残し、主題のページの関連ページは全ページを挙げる", async () => {
    const special = `## 食い違い・未解決\n${line("値が食い違う")}`;
    const main = page(many(5), { id: "main", title: "主題", isMain: true });
    main.body = `${main.body}\n\n${special}\n\n## 関連ページ\n- [[古い題]]`;
    const { bodies } = await run([main, page(many(2, "甲"), { id: "a", title: "甲" }), page(many(2, "乙"), { id: "b", title: "乙" })]);
    const after = bodies.get("main")!;
    expect(after.endsWith(`${special}\n\n## 関連ページ\n- [[甲]]\n- [[乙]]`)).toBe(true);
    expect(after).not.toContain("古い題");
  });

  it.each([
    ["存在しない番号", [1, 2, 3, 4, 99]],
    ["同じ番号の重複", [1, 1, 2, 3, 4]],
  ])("%s を返されたら元の本文のまま", async (_name, answer) => {
    const lines = many(5);
    const { bodies, stats } = await run([page(lines)], async (step, p) =>
      step === "small" ? { sections: [{ heading: "概要", ids: answer }], duplicates: [] } : fake(step, p));
    expect(bodies.get("p1")).toBe(lines.join("\n"));
    expect(stats.reverted).toBe(1);
  });

  it("前の文に頼る行は、直前の行と一緒に動かす", async () => {
    const lines = [line("甲は会社である"), line("同社は電池を作る"), line("乙は大学である"), line("丙は研究所である"), line("丁は学会である")];
    const { bodies } = await run([page(lines)]);
    expect(bodies.get("p1")).toContain(`${lines[0]}\n${lines[1]}`);
  });

  it("止められたらどのページも変えない", async () => {
    const lines = many(10);
    const controller = new AbortController();
    controller.abort();
    const { bodies } = await organizeExtractedPages([page(lines)], { language: "ja", ask: fake, signal: controller.signal });
    expect(bodies.get("p1")).toBe(lines.join("\n"));
  });
});

describe("appendTopicLines", () => {
  it("特別な節・関連ページの節があれば、その手前に足す", () => {
    expect(appendTopicLines("## 要点\n旧\n\n## 食い違い・未解決\n衝突", "新")).toBe("## 要点\n旧\n新\n\n## 食い違い・未解決\n衝突");
    expect(appendTopicLines("旧\n\n## Related pages\n- [[甲]]", "新")).toBe("旧\n新\n\n## Related pages\n- [[甲]]");
    expect(appendTopicLines("旧", "新")).toBe("旧\n新");
    expect(appendTopicLines("", "新")).toBe("新");
  });
});
