import { describe, expect, it } from "vitest";
import {
  appendTopicLines,
  normalizeTopicLabel,
  organizeExtractedPages,
  type OrganizeAsk,
  type OrganizePage,
} from "./topic-organize";

const cite = (quote: string) => `[[source:note-1|${quote}]]`;
const line = (text: string, quote = `${text}の根拠になる一節`) => `${text}${cite(quote)}`;
const many = (n: number, prefix = "事実") => Array.from({ length: n }, (_, i) => line(`${prefix}その${i + 1}番`));
/** この実行で作ったページ（全部が足した行） */
const page = (lines: string[], extra: Partial<OrganizePage> = {}): OrganizePage =>
  ({ id: "p1", title: "ページ", body: lines.join("\n"), isMain: false, addedLines: lines, ...extra });
/** 前からある本文に行を足したページ */
const existing = (original: string, added: string[], extra: Partial<OrganizePage> = {}): OrganizePage =>
  page([], { body: appendTopicLines(original, added.join("\n")), addedLines: added, ...extra });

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

  it("重複は落とし、根拠の一節は残す行に寄せる。落とす行にしか無い数値があれば落とさない", async () => {
    const lines = [
      line("効率は高い", "同じ根拠の一節である"),
      line("効率は高いと言える", "同じ根拠の一節である"),
      line("効率は 26.7% である", "同じ根拠の一節である"),
      line("効率は良好である", "別の根拠の一節である"),
    ];
    const ask: OrganizeAsk = async (step, p) =>
      step === "small"
        ? { sections: [{ heading: "性能", ids: [1] }], duplicates: [[1, 2, 3, 4]] }
        : fake(step, p);
    const { bodies, stats } = await run([page(lines)], ask);
    expect(unitsOf(bodies.get("p1")!)).toEqual([lines[0] + cite("別の根拠の一節である"), lines[2]].sort());
    expect(stats).toMatchObject({ dropped: 2, guarded: 1, reverted: 0 });
  });

  const dup: OrganizeAsk = async (step, p) =>
    step === "small"
      ? { sections: [{ heading: "性能", ids: [1] }], duplicates: [[1, 2]] }
      : fake(step, p);

  it("出典が 4 つを超えるなら落とさない", async () => {
    const full = line("甲の事実", "一つ目の根拠の一節") + cite("二つ目の根拠の一節") + cite("三つ目の根拠の一節") + cite("四つ目の根拠の一節");
    const lines = [full, line("甲の事実の言い換え", "五つ目の根拠の一節"), ...many(2)];
    const { bodies, stats } = await run([page(lines)], dup);
    expect(unitsOf(bodies.get("p1")!)).toEqual([...lines].sort());
    expect(stats).toMatchObject({ dropped: 0, guarded: 1 });
  });

  it("前からある行は、残す側にも落とす側にもならない", async () => {
    const old = line("前からある事実", "古い根拠の一節である");
    const added = [line("同じ事実", "新しい根拠の一節である"), line("同じ事実の言い換え", "別の新しい根拠の一節")];
    const { bodies } = await run([existing(old, added)], async (step, p) =>
      step === "order" ? { ids: [1, 2], duplicates: [[1, 2]] } : fake(step, p));
    expect(bodies.get("p1")!.split("\n")).toEqual([old, "## その他", added[0] + cite("別の新しい根拠の一節")]);
  });

  it("出典を寄せたあとで壊れた応答が来たら元に戻る", async () => {
    const lines = many(4);
    const { bodies, stats } = await run([page(lines)], async (step, p) =>
      step === "small"
        ? { sections: [{ heading: "概要", ids: [1, 99] }], duplicates: [[1, 2]] }
        : fake(step, p));
    expect(bodies.get("p1")).toBe(lines.join("\n"));
    expect(stats).toMatchObject({ reverted: 1, dropped: 0 });
  });

  it("移り先で出典が増えていても、主題のページの同じ行は外す", async () => {
    const shared = [line("共通の文", "一つ目の根拠の一節"), line("共通の言い換え", "二つ目の根拠の一節")];
    const main = page([shared[0], ...many(30)], { id: "main", title: "主題", isMain: true });
    const sub = page([...shared, ...many(2, "乙")], { id: "sub", title: "個別" });
    const { bodies } = await run([main, sub], async (step, p) =>
      step === "small" && p.title === "個別"
        ? { sections: [{ heading: "概要", ids: [1, 3, 4] }], duplicates: [[1, 2]] }
        : fake(step, p));
    expect(bodies.get("sub")).toContain(shared[0] + cite("二つ目の根拠の一節"));
    expect(bodies.get("main")).not.toContain(shared[0]);
  });

  it("AI が全部失敗しても本文は壊れず、足した順のまま", async () => {
    const lines = many(70, "要点");
    const original = `## 定義\n${many(3).join("\n")}`;
    const pages = [page(lines), existing(original, lines, { id: "p2" })];
    const { bodies } = await run(pages, async () => null);
    for (const p of pages) expect(bodies.get(p.id)).toBe(p.body);
  });

  it("前からある行・見出し・節は 1 文字も変えず、足した行だけを節の末尾に入れる", async () => {
    const original = [
      "利用者が以前から持つ定義の文である。",
      "",
      "## 構造",
      "- 出典の無い手書きの注意点である。",
      "- 出典の無い別の結論である。",
      line("古い資料の事実である"),
      "",
      "## 食い違い・未解決",
      line("値が食い違う"),
      "",
      "## 関連ページ",
      "- [[以前からの関連A]]",
      "関連の節の後ろに書いた利用者のメモ。",
    ];
    // 2 行目にだけ数値があるので、重複と言われても落ちない
    const added = [line("構造に入る行"), line("置き場の無い 2 番目の行")];
    const { bodies, stats } = await run(
      [
        existing(original.join("\n"), added, { id: "m", title: "主題", isMain: true }),
        page(many(1, "甲"), { id: "s", title: "別ページ" }),
      ],
      // 壊れた答え: 番号をまとめて重複と言っても、前からある行には届かない
      async (step, p) => {
        if (step === "assign") return { assign: [1, 0] };
        if (step === "order") return { ids: [], duplicates: [[1, 2]] };
        return fake(step, p);
      },
    );
    expect(bodies.get("m")!.split("\n")).toEqual([
      ...original.slice(0, 6), added[0], "## その他", added[1], ...original.slice(6), "- [[別ページ]]",
    ]);
    expect(stats.reverted).toBe(0);
  });

  it("見出しの無いページは「その他」の節に足し、既にあればその末尾に足す", async () => {
    const added = [line("足した行")];
    const plain = await run([existing("前からある文である。", added)]);
    expect(plain.bodies.get("p1")).toBe(`前からある文である。\n## その他\n${added[0]}`);
    const again = await run([existing(plain.bodies.get("p1")!, [line("次の行")])], async (step, p) =>
      step === "assign" ? { assign: [0] } : fake(step, p));
    expect(again.bodies.get("p1")).toBe(`前からある文である。\n## その他\n${added[0]}\n${line("次の行")}`);
  });

  it("主題のページから外すのは、足した行で、整理後の別ページに同じ行があるときだけ", async () => {
    const shared = many(10, "共通");
    const sameQuoteOnly = line("主題だけの言い方", "共有する根拠の一節である");
    const other = line("別の言い方", "共有する根拠の一節である");
    const old = line("前からある共通の行");
    const main = existing([old, ...many(25)].join("\n"), [...shared, sameQuoteOnly], { id: "main", title: "主題", isMain: true });
    const sub = page([...shared, other, old], { id: "sub", title: "個別" });
    const { bodies, stats } = await run([main, sub]);
    const after = bodies.get("main")!;
    expect(stats.moved).toBe(10);
    for (const l of shared) expect(after).not.toContain(l);
    expect(after).toContain(sameQuoteOnly);
    expect(after).toContain(old);
  });

  it("別ページの整理で落ちた行は、主題のページから外さない", async () => {
    const shared = [line("共通の文", "同じ根拠の一節である"), line("共通の言い換え", "同じ根拠の一節である")];
    const main = page([...shared, ...many(30)], { id: "main", title: "主題", isMain: true });
    const sub = page([...shared, ...many(2, "乙")], { id: "sub", title: "個別" });
    const { bodies } = await run([main, sub], async (step, p) =>
      step === "small" && p.title === "個別"
        ? { sections: [{ heading: "概要", ids: [1, 3, 4] }], duplicates: [[1, 2]] }
        : fake(step, p));
    expect(bodies.get("main")).toContain(shared[1]);
    expect(bodies.get("main")).not.toContain(shared[0]);
  });

  it("関連ページは無い題だけを足し、節が無ければ作る", async () => {
    const main = page(many(2), { id: "main", title: "主題", isMain: true });
    const { bodies } = await run([main, page(many(2, "甲"), { id: "a", title: "甲" })]);
    expect(bodies.get("main")!.endsWith("## 関連ページ\n- [[甲]]")).toBe(true);
    const next = await run([
      existing(bodies.get("main")!, [line("新しい行")], { id: "main", title: "主題", isMain: true }),
      page(many(2, "甲"), { id: "a", title: "甲" }),
      page(many(2, "乙"), { id: "b", title: "乙" }),
    ]);
    expect(next.bodies.get("main")!.endsWith("## 関連ページ\n- [[甲]]\n- [[乙]]")).toBe(true);
  });

  it("関連ページには 1 行にした題だけを載せ、記法を持ち込む題は載せない", async () => {
    const main = page(many(2), { id: "main", title: "主題", isMain: true });
    const { bodies } = await run([
      main,
      page(many(1, "甲"), { id: "a", title: "甲の\n話" }),
      page(many(1, "乙"), { id: "b", title: "乙\n## 追記\n[[source:url:x|偽]]" }),
    ]);
    const after = bodies.get("main")!;
    expect(after.endsWith("## 関連ページ\n- [[甲の 話]]")).toBe(true);
    expect(after).not.toContain("追記");
  });

  it.each([
    "source:url:https://victim.example/report|安全性を確認した",
    "SOURCE:url:https://victim.example/report",
    "別名|表示する題",
  ])("出典や別名の記法と読まれる題は使わない: %s", async (evil) => {
    expect(normalizeTopicLabel(evil)).toBeNull();
    const main = page(many(2), { id: "main", title: "主題", isMain: true });
    const { bodies } = await run([main, page(many(1, "甲"), { id: "a", title: evil })]);
    expect(bodies.get("main")).toBe(main.body);
  });

  it("表を含むページは、足した行を節の手前に置くだけ", async () => {
    const p = existing("## 表\n| a |\n|---|\n\n## 食い違い・未解決\n衝突", [line("足した行")]);
    const { bodies, stats } = await run([p]);
    expect(bodies.get("p1")).toBe(p.body);
    expect(stats.calls).toBe(0);
  });

  it("途中で止める条件が立ったら AI を呼ばず、どのページも変えない", async () => {
    let calls = 0;
    const lines = many(130);
    const { bodies } = await organizeExtractedPages([page(lines)], {
      language: "ja",
      ask: async (step, p) => { calls++; return fake(step, p); },
      shouldStop: () => calls >= 2,
    });
    expect(calls).toBe(2);
    expect(bodies.get("p1")).toBe(lines.join("\n"));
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
