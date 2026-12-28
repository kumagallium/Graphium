import { describe, expect, it } from "vitest";
import {
  candidateTerms,
  compileTerms,
  findTermRanges,
  findTermRangesCompiled,
  type Term,
} from "./find-term-ranges";

const terms = (...titles: string[]): Term[] => titles.map((title) => ({ id: title, title }));
/** 当たった本文の切り出し */
const hits = (text: string, list: Term[], options?: Parameters<typeof findTermRanges>[2]) =>
  findTermRanges(text, list, options).map((r) => text.slice(r.start, r.end));

describe("findTermRanges: 語の作り方", () => {
  it("題を NFKC にし、末尾の括弧書きを 1 つ外す（添字は元の本文）", () => {
    const list: Term[] = [{ id: "a", title: "Ｐｏｏｌｉｓｈ（液種）" }];
    expect(findTermRanges("前日に Poolish を作る", list)).toEqual([{ start: 4, end: 11, termId: "a" }]);
  });

  it("括弧書きは末尾の 1 つだけ外す", () => {
    const list = terms("サワー種 (ライ麦) (冬)");
    expect(hits("サワー種 (ライ麦) を継ぐ", list)).toEqual(["サワー種 (ライ麦)"]);
  });

  it("3 文字未満の語は使わない", () => {
    expect(hits("生地と酵母とライ麦", terms("生地", "酵母（自家製）", "ライ麦"))).toEqual(["ライ麦"]);
  });

  it("空白を除いて小文字にすると同じ語が 2 件以上あれば、どれも使わない", () => {
    const list: Term[] = [
      { id: "a", title: "Bench rest" },
      { id: "b", title: "benchrest" },
      { id: "c", title: "Poolish" },
    ];
    expect(hits("Bench rest, then benchrest the Poolish", list)).toEqual(["Poolish"]);
  });

  it("重複した語は、片方を excludeIds で外しても使わない", () => {
    const list: Term[] = [
      { id: "a", title: "サワー種" },
      { id: "b", title: "サワー種（冬）" },
    ];
    expect(hits("サワー種を継ぐ", list, { excludeIds: new Set(["b"]) })).toEqual([]);
  });

  it("本文の全角英数にも当たる", () => {
    expect(hits("Ｐｏｏｌｉｓｈ を作る", terms("Poolish"))).toEqual(["Ｐｏｏｌｉｓｈ"]);
  });
});

describe("findTermRanges: 境界", () => {
  it("ASCII の語は大小を無視し、前後が英数字なら当てない", () => {
    const list = terms("Rye");
    expect(hits("Ryegrass is not flour", list)).toEqual([]);
    expect(hits("10rye", list)).toEqual([]);
    expect(hits("use RYE flour", list)).toEqual(["RYE"]);
    expect(hits("ライ麦(rye)を使う", list)).toEqual(["rye"]);
  });

  it("かな・漢字まじりの語は部分一致", () => {
    expect(hits("今日のライ麦パンは加水率高め", terms("ライ麦", "加水率"))).toEqual(["ライ麦", "加水率"]);
    expect(hits("オートリーズ後にこねる", terms("オートリーズ"))).toEqual(["オートリーズ"]);
  });

  it("非 ASCII の語の中の英字は大小を無視する", () => {
    expect(hits("poolish法で仕込む", terms("Poolish法"))).toEqual(["poolish法"]);
  });

  it("「ライセンス」の中の「センス」には当たらない", () => {
    const list = terms("センス");
    expect(hits("ライセンスを確認する", list)).toEqual([]);
    expect(hits("塩のセンスが問われる", list)).toEqual(["センス"]);
  });

  it("カタカナ語は、前後がカタカナ・長音なら当てない", () => {
    const list = terms("ロール");
    expect(hits("コントロール", list)).toEqual([]);
    expect(hits("ロールパン", list)).toEqual([]);
    expect(hits("ロールーと", list)).toEqual([]);
    expect(hits("バターロール", list)).toEqual([]);
    expect(hits("塩ロールを焼く", list)).toEqual(["ロール"]);
  });

  it("利用者の題の記号はそのままの文字として扱う", () => {
    const list = terms("T65 (粉)", "a+b*c", "[x]?");
    expect(hits("T65 と a+b*c と [x]?", list)).toEqual(["T65", "a+b*c", "[x]?"]);
    expect(hits("aabc", list)).toEqual([]);
  });
});

describe("findTermRanges: 重なりと件数", () => {
  it("重なったら長い語を優先し、結果は start 順", () => {
    const list = terms("サワー種", "ライ麦サワー種", "加水率");
    expect(hits("加水率とライ麦サワー種の話", list)).toEqual(["加水率", "ライ麦サワー種"]);
  });

  it("同じ長さで重なったら、先に出るほう", () => {
    expect(hits("高加水率", terms("加水率", "高加水"))).toEqual(["高加水"]);
  });

  it("firstOnly は既定で有効。false なら全部返す", () => {
    const list = terms("ライ麦");
    const text = "ライ麦と、もう一度ライ麦";
    expect(findTermRanges(text, list)).toHaveLength(1);
    expect(findTermRanges(text, list)[0].start).toBe(0);
    expect(findTermRanges(text, list, { firstOnly: false })).toHaveLength(2);
  });

  it("長い語に取られた短い語は、次の出現が 1 か所目になる", () => {
    const list = terms("サワー種", "ライ麦サワー種");
    const ranges = findTermRanges("ライ麦サワー種とサワー種", list);
    expect(ranges.map((r) => [r.start, r.termId])).toEqual([
      [0, "ライ麦サワー種"],
      [8, "サワー種"],
    ]);
  });

  it("excludeIds の語は使わない", () => {
    expect(
      hits("ライ麦と加水率", terms("ライ麦", "加水率"), { excludeIds: new Set(["ライ麦"]) }),
    ).toEqual(["加水率"]);
  });

  it("語や本文が空なら何も返さない", () => {
    expect(findTermRanges("", terms("ライ麦"))).toEqual([]);
    expect(findTermRanges("ライ麦", [])).toEqual([]);
  });
});

describe("compileTerms / candidateTerms", () => {
  it("compiled 版は findTermRanges と同じ結果を返す", () => {
    const list = terms("Poolish", "サワー種", "生地");
    const text = "サワー種と Poolish、もう一度 poolish";
    expect(findTermRangesCompiled(text, compileTerms(list))).toEqual(findTermRanges(text, list));
    expect(findTermRangesCompiled(text, compileTerms(list), { firstOnly: false })).toEqual(
      findTermRanges(text, list, { firstOnly: false }),
    );
  });

  it("文書に出うる語だけに絞る（大小は無視）", () => {
    const compiled = compileTerms(terms("Poolish", "サワー種", "オートリーズ"));
    expect(candidateTerms("POOLISH を仕込む", compiled).matchers.map((m) => m.id)).toEqual(["Poolish"]);
  });

  it("重複の判定は絞る前の一覧で行う", () => {
    const compiled = compileTerms([
      { id: "a", title: "Bench rest" },
      { id: "b", title: "benchrest" },
    ]);
    expect(candidateTerms("Bench rest", compiled).matchers).toEqual([]);
  });
});

describe("本文の字の形をそろえて当てる", () => {
  it("全角の英数字で書いた語に当たり、元の本文の位置を返す", () => {
    expect(hits("今日はＰＣＲを回した", terms("PCR"))).toEqual(["ＰＣＲ"]);
  });

  it("半角カタカナ（濁点つき）で書いた語に当たる", () => {
    expect(hits("ｸﾞﾙﾃﾝが弱い", terms("グルテン"))).toEqual(["ｸﾞﾙﾃﾝ"]);
  });

  it("そろえると長さが変わる字の後ろでも、位置がずれない", () => {
    expect(hits("㍍と①の後のPoolish", terms("Poolish"))).toEqual(["Poolish"]);
  });

  it("全角の英字に続く語は、英数字の境界の決まりで当てない", () => {
    expect(hits("ＸPoolish", terms("Poolish"))).toEqual([]);
  });
});

describe("空白の入れ方の違い", () => {
  it("英数字の題は、空白の数や種類が違っても当たる", () => {
    expect(hits("after a bench  rest", terms("Bench rest"))).toEqual(["bench  rest"]);
    expect(hits("after a bench　rest", terms("Bench rest"))).toEqual(["bench　rest"]);
    expect(hits("after a bench\u00a0rest", terms("Bench rest"))).toEqual(["bench\u00a0rest"]);
  });

  it("英数字の題は、空白を詰めた語には当てない", () => {
    expect(hits("the benchrest", terms("Bench rest"))).toEqual([]);
  });

  it("日本語の題の中の空白は、本文に無くても当たる", () => {
    expect(hits("ライ麦サワー種を足す", terms("ライ麦 サワー種"))).toEqual(["ライ麦サワー種"]);
    expect(hits("ライ麦　サワー種を足す", terms("ライ麦 サワー種"))).toEqual(["ライ麦　サワー種"]);
  });
});
