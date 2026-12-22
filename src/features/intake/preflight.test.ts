// 取り込み前の確認の純関数のテスト
import { describe, it, expect } from "vitest";
import {
  PREFLIGHT_MIN_BYTES,
  PREFLIGHT_MIN_FILES,
  estimateRemainingMs,
  filterByKinds,
  formatRemaining,
  needsPreflight,
  summarizeIntake,
  addKnownSizes,
  sumKinds,
} from "./preflight";
import type { IntakeFile } from "./types";

function f(name: string, size?: number, path: string = name): IntakeFile {
  return { path, name, type: "", size, getFile: () => Promise.reject(new Error("unused")) };
}

// t は「キー:パラメータ」の形に潰して、分岐だけ確かめる
const t = (key: string, params?: Record<string, string>) =>
  params ? `${key}:${Object.values(params).join(",")}` : key;

describe("summarizeIntake", () => {
  it("種類ごとに件数と容量を数え、対象外・隠しファイルは数えない", () => {
    const s = summarizeIntake([
      f("a.md", 10),
      f("b.pdf", 100),
      f("c.docx", 200),
      f("d.png", 1000),
      f("e.mp4", 5000),
      f("f.csv", 7),
      f("g.zip", 99),
      f(".hidden.png", 99, ".git/.hidden.png"),
    ]);
    expect(s.kinds.note).toEqual({ count: 1, bytes: 10, bytesKnown: true, unknown: 0 });
    expect(s.kinds.document).toEqual({ count: 2, bytes: 300, bytesKnown: true, unknown: 0 });
    expect(s.kinds.image.count).toBe(1);
    expect(s.kinds.video.bytes).toBe(5000);
    expect(s.kinds.data.count).toBe(1);
    expect(s.kinds.audio.count).toBe(0);
    expect(s.total).toEqual({ count: 6, bytes: 6317, bytesKnown: true, unknown: 0 });
  });

  it("size が分からないファイルは容量に足さず、bytesKnown が false になる", () => {
    const s = summarizeIntake([f("a.png", 100), f("b.png")]);
    expect(s.kinds.image).toEqual({ count: 2, bytes: 100, bytesKnown: false, unknown: 1 });
    expect(s.total.bytesKnown).toBe(false);
    expect(s.kinds.video.bytesKnown).toBe(true);
  });
});

describe("sumKinds", () => {
  it("選んだ種類だけ合計する", () => {
    const s = summarizeIntake([f("a.png", 100), f("b.mp4", 900), f("c.pdf")]);
    const sum = sumKinds(s, new Set(["image", "video"]));
    expect(sum).toEqual({ count: 2, bytes: 1000, bytesKnown: true, unknown: 0 });
    expect(sumKinds(s, new Set(["document"])).bytesKnown).toBe(false);
  });
});

describe("needsPreflight", () => {
  it("件数のしきい値ちょうどで true、1 つ手前で false", () => {
    const many = (n: number) => Array.from({ length: n }, (_, i) => f(`n${i}.md`, 1));
    expect(needsPreflight(summarizeIntake(many(PREFLIGHT_MIN_FILES)))).toBe(true);
    expect(needsPreflight(summarizeIntake(many(PREFLIGHT_MIN_FILES - 1)))).toBe(false);
  });

  it("分かっている合計が 1 GiB 以上で true", () => {
    expect(needsPreflight(summarizeIntake([f("a.mp4", PREFLIGHT_MIN_BYTES)]))).toBe(true);
    expect(needsPreflight(summarizeIntake([f("a.mp4", PREFLIGHT_MIN_BYTES - 1)]))).toBe(false);
  });

  it("大きさが分からないときは件数だけで判定する", () => {
    expect(needsPreflight(summarizeIntake([f("a.mp4")]))).toBe(false);
  });
});

describe("filterByKinds", () => {
  it("選んだ種類だけ残し、対象外のファイルは残す", () => {
    const files = [f("a.md"), f("b.png"), f("c.mp4"), f("d.zip")];
    const kept = filterByKinds(files, new Set(["image"]));
    expect(kept.map((x) => x.name)).toEqual(["b.png", "d.zip"]);
  });
});

describe("estimateRemainingMs", () => {
  it("経過 10 秒未満は null", () => {
    expect(estimateRemainingMs({ elapsedMs: 9_999, doneCount: 50, totalCount: 100 })).toBeNull();
  });

  it("進みが 2% 未満は null", () => {
    expect(estimateRemainingMs({ elapsedMs: 60_000, doneCount: 1, totalCount: 100 })).toBeNull();
    expect(estimateRemainingMs({ elapsedMs: 60_000, doneCount: 2, totalCount: 100 })).not.toBeNull();
  });

  it("件数の進みから出す（半分終わって 60 秒なら残り 60 秒）", () => {
    expect(estimateRemainingMs({ elapsedMs: 60_000, doneCount: 50, totalCount: 100 })).toBe(60_000);
  });

  it("バイトが分かり進んでいればバイトの進みを使う", () => {
    // 件数は 50% だがバイトは 25% → 残りは経過の 3 倍
    expect(
      estimateRemainingMs({ elapsedMs: 60_000, doneCount: 50, totalCount: 100, doneBytes: 25, totalBytes: 100 }),
    ).toBe(180_000);
  });

  it("doneBytes が 0 のときは件数にフォールバックする", () => {
    expect(
      estimateRemainingMs({ elapsedMs: 60_000, doneCount: 50, totalCount: 100, doneBytes: 0, totalBytes: 100 }),
    ).toBe(60_000);
  });

  it("全部終わっていれば 0", () => {
    expect(estimateRemainingMs({ elapsedMs: 60_000, doneCount: 100, totalCount: 100 })).toBe(0);
  });
});

describe("formatRemaining", () => {
  const MIN = 60_000;
  it("1 分未満は まもなく", () => {
    expect(formatRemaining(59_000, t)).toBe("intake.remaining.soon");
  });
  it("1 時間未満は分", () => {
    expect(formatRemaining(12 * MIN, t)).toBe("intake.remaining.minutes:12");
  });
  it("1 時間以上は 10 分刻み。0 分なら省く", () => {
    expect(formatRemaining(60 * MIN, t)).toBe("intake.remaining.hours:1");
    expect(formatRemaining(95 * MIN, t)).toBe("intake.remaining.hoursMinutes:1,40");
    expect(formatRemaining(121 * MIN, t)).toBe("intake.remaining.hoursMinutes:2,10");
  });
  it("24 時間以上は日", () => {
    expect(formatRemaining(48 * 60 * MIN, t)).toBe("intake.remaining.days:2");
  });
});

describe("addKnownSizes", () => {
  const file = (name: string, size?: number) => ({ path: name, name, type: "", size, getFile: async () => new File([], name) });

  it("あとから分かった大きさを足し、その種類が出そろったら「以上」を外す", () => {
    const before = summarizeIntake([file("a.mp4"), file("b.mp4"), file("c.pdf")]);
    expect(before.kinds.video).toMatchObject({ bytes: 0, bytesKnown: false, unknown: 2 });

    const half = addKnownSizes(before, [file("a.mp4", 700)]);
    expect(half.kinds.video).toMatchObject({ count: 2, bytes: 700, bytesKnown: false, unknown: 1 });
    expect(half.total).toMatchObject({ bytes: 700, bytesKnown: false, unknown: 2 });

    const done = addKnownSizes(half, [file("b.mp4", 300), file("c.pdf", 5)]);
    expect(done.kinds.video).toMatchObject({ bytes: 1000, bytesKnown: true, unknown: 0 });
    expect(done.total).toMatchObject({ count: 3, bytes: 1005, bytesKnown: true, unknown: 0 });
    // 元の集計は書き換えない
    expect(before.kinds.video.bytes).toBe(0);
  });
});
