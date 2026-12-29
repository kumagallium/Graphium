// i18n モジュールのテスト
// Context 外で使う翻訳ユーティリティ（t, syncLocale, getLocale, getDisplayLabel, getDisplayLabelName）を検証

import { readFileSync } from "node:fs";
import { describe, it, expect, beforeEach } from "vitest";
import {
  t,
  syncLocale,
  getLocale,
  getDisplayLabel,
  getDisplayLabelName,
} from "./index";
import type { WikiKind } from "../lib/document-types";

// 各テストの前にロケールを英語にリセットし、テスト間の汚染を防ぐ
beforeEach(() => {
  syncLocale("en");
});

// ── 値の中の $& などは置換パターンとして解釈しない ──
describe("t() の値の置換", () => {
  it("値の `$&` `$1` `$$` をそのまま出す", () => {
    expect(t("mcpApp.linkRequest", { url: "a$&b$1c$$d" })).toContain("a$&b$1c$$d");
  });
});

// ── t() 関数 ──

describe("t()", () => {
  it("既知のキーに対して正しい英語翻訳を返す", () => {
    expect(t("common.save")).toBe("Save");
    expect(t("common.close")).toBe("Close");
    expect(t("status.done")).toBe("Done");
    expect(t("label.step")).toBe("Step");
  });

  it("辞書に存在しないキーはキー自体をそのまま返す（フォールバック）", () => {
    expect(t("nonexistent.key")).toBe("nonexistent.key");
    expect(t("")).toBe("");
    expect(t("totally.unknown.deep.key")).toBe("totally.unknown.deep.key");
  });

  it("パラメータ置換 ({param} 形式) が正しく動作する", () => {
    // {n} プレースホルダーを持つキー
    expect(t("step.defaultTitle", { n: "3" })).toBe("Step 3");
    // {count} プレースホルダー
    expect(t("linkBadge.linkCount", { count: "5" })).toBe("5 links");
    // 複数パラメータ
    expect(t("provPanel.graphStats", { nodes: "10", relations: "3" })).toBe(
      "10 nodes · 3 relations",
    );
    expect(
      t("nav.noteCount", { filtered: "5", total: "20" }),
    ).toBe("5 / 20 notes");
  });

  it("パラメータ指定があってもキーが存在しなければキー自体を返す", () => {
    expect(t("missing.key", { name: "value" })).toBe("missing.key");
  });
});

// ── getDisplayLabel() ──

describe("getDisplayLabel()", () => {
  it("内部キーをロケールに応じた表示ラベルに変換する（英語）", () => {
    expect(getDisplayLabel("procedure")).toBe("[Step]");
    expect(getDisplayLabel("plan")).toBe("[Plan]");
    expect(getDisplayLabel("result")).toBe("[Result]");
    expect(getDisplayLabel("material")).toBe("[Material]");
    expect(getDisplayLabel("tool")).toBe("[Tool]");
    expect(getDisplayLabel("attribute")).toBe("[Condition]");
    expect(getDisplayLabel("output")).toBe("[Output]");
    expect(getDisplayLabel("prev-procedure")).toBe("[Prior step]");
  });

  it("旧ブラケット表記は normalize 経由で内部キーとして解決される", () => {
    expect(getDisplayLabel("[手順]")).toBe("[Step]");
    expect(getDisplayLabel("[材料]")).toBe("[Material]");
    expect(getDisplayLabel("[ツール]")).toBe("[Tool]");
  });

  it("マップに存在しないフリーラベルはそのまま返す", () => {
    expect(getDisplayLabel("[カスタム]")).toBe("[カスタム]");
    expect(getDisplayLabel("[自由入力]")).toBe("[自由入力]");
    expect(getDisplayLabel("plain text")).toBe("plain text");
  });

  it("日本語ロケールでは日本語の表示ラベルを返す", () => {
    syncLocale("ja");
    expect(getDisplayLabel("procedure")).toBe("[ステップ]");
    expect(getDisplayLabel("plan")).toBe("[計画]");
    expect(getDisplayLabel("result")).toBe("[結果]");
    expect(getDisplayLabel("material")).toBe("[材料]");
    expect(getDisplayLabel("output")).toBe("[できたもの]");
  });
});

// ── getDisplayLabelName() ──

describe("getDisplayLabelName()", () => {
  it("括弧付きの表示名から括弧を除去する", () => {
    expect(getDisplayLabelName("procedure")).toBe("Step");
    expect(getDisplayLabelName("plan")).toBe("Plan");
    expect(getDisplayLabelName("result")).toBe("Result");
    expect(getDisplayLabelName("material")).toBe("Material");
    expect(getDisplayLabelName("attribute")).toBe("Condition");
    expect(getDisplayLabelName("output")).toBe("Output");
    expect(getDisplayLabelName("prev-procedure")).toBe("Prior step");
  });

  it("括弧なしの文字列はそのまま返す", () => {
    expect(getDisplayLabelName("text")).toBe("text");
    expect(getDisplayLabelName("plain label")).toBe("plain label");
  });

  it("マップに存在しない括弧付き文字列はそのまま括弧を除去する", () => {
    // [カスタム] はマップに存在しない → getDisplayLabel がそのまま返す → 括弧除去
    expect(getDisplayLabelName("[カスタム]")).toBe("カスタム");
  });
});

// ── syncLocale() + getLocale() ──

describe("syncLocale() / getLocale()", () => {
  it("デフォルトロケールは 'en' である", () => {
    // beforeEach で syncLocale("en") を呼んでいるので "en" になる
    // テスト環境では localStorage/navigator が利用不可のため detectLocale() も "en" を返す
    expect(getLocale()).toBe("en");
  });

  describe("Knowledge layer terminology", () => {
    it("日本語UIではanswerを問答（Q&A）として表示する", () => {
      syncLocale("ja");
      expect(t("wikiList.kindTopic")).toBe("トピック");
      expect(t("wikiList.kindAnswer")).toBe("問答（Q&A）");
      expect(t("skill.knowledgeSchemaDescription")).toContain("トピック・問答（Q&A）・知見");
    });

    it("英語UIではTopics/Q&Aを表示する", () => {
      syncLocale("en");
      expect(t("wikiList.kindTopic")).toBe("Topics");
      expect(t("wikiList.kindAnswer")).toBe("Q&A");
    });

    // グラフの凡例・島の見出しは t(`knowledge.kind.${kind}`) で引く。キーが欠けると
    // 「knowledge.kind.answer」のような生のキーが画面に出る（素材の全画面グラフで出ていた）。
    // satisfies で WikiKind を全部並べさせ、種類が増えたら型チェックで気づけるようにする。
    it("すべての WikiKind に日英の knowledge.kind.* がある", () => {
      const kinds = Object.keys({
        summary: true,
        claim: true,
        atom: true,
        synthesis: true,
        topic: true,
        answer: true,
      } satisfies Record<WikiKind, true>);
      for (const locale of ["en", "ja"] as const) {
        syncLocale(locale);
        for (const kind of kinds) {
          expect(t(`knowledge.kind.${kind}`), `${locale}: ${kind}`).not.toBe(`knowledge.kind.${kind}`);
        }
      }
      syncLocale("ja");
      expect(t("knowledge.kind.answer")).toBe("問答（Q&A）");
      syncLocale("en");
      expect(t("knowledge.kind.answer")).toBe("Q&A");
    });
  });

  it("syncLocale('ja') 後に t() が日本語翻訳を返す", () => {
    syncLocale("ja");
    expect(getLocale()).toBe("ja");
    expect(t("common.save")).toBe("保存");
    expect(t("common.close")).toBe("閉じる");
    expect(t("status.done")).toBe("完了");
    expect(t("label.step")).toBe("ステップ");
  });

  it("syncLocale('en') で英語に戻せる", () => {
    syncLocale("ja");
    expect(t("common.save")).toBe("保存");

    syncLocale("en");
    expect(getLocale()).toBe("en");
    expect(t("common.save")).toBe("Save");
  });

  it("日本語ロケールでもパラメータ置換が正しく動作する", () => {
    syncLocale("ja");
    expect(t("linkBadge.linkCount", { count: "3" })).toBe("3 リンク");
    expect(t("provPanel.graphStats", { nodes: "5", relations: "2" })).toBe(
      "5 ノード · 2 リレーション",
    );
  });
});

// ── 共有テンプレートの失敗文言（en / ja 両方に必要）──
// 失敗のときだけ出る文言は実機で気づきにくく、片方の辞書に入れ忘れると
// キーがそのまま画面に出る。両ロケールで訳が引けることをここで担保する。

describe("共有テンプレートから新規ノートを作るときの文言", () => {
  const keys = [
    "library.templateNotFound",
    "library.createFromTemplateFailed",
    "library.createFromTemplateMediaMissing",
  ];

  it("en / ja とも訳が引ける（キーがそのまま返らない）", () => {
    for (const key of keys) {
      expect(t(key)).not.toBe(key);
    }
    syncLocale("ja");
    for (const key of keys) {
      expect(t(key)).not.toBe(key);
    }
  });

  it("パラメータが置換される", () => {
    expect(t("library.createFromTemplateFailed", { error: "boom" })).toContain("boom");
    expect(t("library.createFromTemplateMediaMissing", { count: "2" })).toContain("2");
    syncLocale("ja");
    expect(t("library.createFromTemplateFailed", { error: "boom" })).toContain("boom");
    expect(t("library.createFromTemplateMediaMissing", { count: "2" })).toContain("2");
  });
});

// ── detectLocale() の間接テスト ──

describe("detectLocale() の振る舞い（getLocale() 経由で確認）", () => {
  it("テスト環境（localStorage/navigator 利用不可）ではフォールバックとして 'en' を返す", () => {
    // detectLocale() は直接エクスポートされていないが、モジュール初期化時に呼ばれる
    // テスト環境では try-catch で例外をキャッチし "en" を返す設計
    // beforeEach で syncLocale("en") を呼んでいるため、ここでは "en" であることを確認
    expect(getLocale()).toBe("en");
  });
});

// ── maintenance.* の ja / en キー一致 ──

describe("maintenance.* のキー", () => {
  it("ja と en で同じキー集合を持つ", async () => {
    const { ja } = await import("./ja");
    const { en } = await import("./en");
    const pick = (d: Record<string, string>) =>
      Object.keys(d)
        .filter((k) => k.startsWith("maintenance."))
        .sort();
    expect(pick(ja)).toEqual(pick(en));
  });
});

// ── ko 辞書の検査 ──
// en / ja を変えただけで CI が落ちないよう、既定では差分を数えて知らせるだけにする
// （足りないキーは en で表示され、プレースホルダが食い違う訳は translate() が en に替える）。
// 訳を追いかけるときは GRAPHIUM_I18N_STRICT=1 で厳密に検査する:
//   GRAPHIUM_I18N_STRICT=1 pnpm vitest run src/i18n
// 意図して en と同じ値を置くキー（ブランド名・関数の書式など）は、ko.ts のその行末に
// 「// 영어 유지」と書く。これが許可リストで、訳し忘れ（en の値の写し）と区別する。

const STRICT_I18N = process.env.GRAPHIUM_I18N_STRICT === "1";

const placeholders = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

/** ko.ts のうち「// 영어 유지」を付けたキー */
function keysMarkedSameAsEn(): Set<string> {
  const source = readFileSync(new URL("./ko.ts", import.meta.url), "utf8");
  const keys = new Set<string>();
  for (const line of source.split("\n")) {
    const m = line.match(/^\s*"([^"]+)":.*\/\/ 영어 유지\s*$/);
    if (m) keys.add(m[1]);
  }
  return keys;
}

describe("ko 辞書（既定: 差分を知らせるだけで落とさない）", () => {
  it("en との差分を数えて表示する", async () => {
    const { ko } = await import("./ko");
    const { en } = await import("./en");
    const missing = Object.keys(en).filter((k) => !(k in ko)).length;
    const unknown = Object.keys(ko).filter((k) => !(k in en)).length;
    const mismatched = Object.keys(ko)
      .filter((k) => k in en)
      .filter((k) => placeholders(ko[k]).join(",") !== placeholders(en[k]).join(",")).length;
    if (missing + unknown + mismatched > 0) {
      console.warn(
        `[i18n] ko: ${missing} missing, ${unknown} unknown, ${mismatched} placeholder mismatch ` +
          "(shown in English for now; GRAPHIUM_I18N_STRICT=1 lists them)",
      );
    }
  });
});

describe.runIf(STRICT_I18N)("ko 辞書（GRAPHIUM_I18N_STRICT=1 のときだけ厳密に検査）", () => {
  it("en と同じキー集合を持つ", async () => {
    const { ko } = await import("./ko");
    const { en } = await import("./en");
    const missing = Object.keys(en).filter((k) => !(k in ko));
    const unknown = Object.keys(ko).filter((k) => !(k in en));
    expect({ missing, unknown }).toEqual({ missing: [], unknown: [] });
  });

  it("en と同じ値は「// 영어 유지」を付けたキーだけ（付けたキーは en と同じ値）", async () => {
    const { ko } = await import("./ko");
    const { en } = await import("./en");
    const marked = keysMarkedSameAsEn();
    const sameButUnmarked = Object.keys(ko).filter((k) => ko[k] === en[k] && !marked.has(k));
    const markedButDifferent = [...marked].filter((k) => ko[k] !== en[k]);
    expect({ sameButUnmarked, markedButDifferent }).toEqual({ sameButUnmarked: [], markedButDifferent: [] });
  });

  it("訳のプレースホルダが en と一致する", async () => {
    const { ko } = await import("./ko");
    const { en } = await import("./en");
    const mismatched = Object.keys(ko)
      .filter((k) => k in en)
      .filter((k) => placeholders(ko[k]).join(",") !== placeholders(en[k]).join(","));
    expect(mismatched).toEqual([]);
  });

  it("空の訳を持たない（文を組み立てる断片で ja も空にしているキーは除く）", async () => {
    const { ko } = await import("./ko");
    const { ja } = await import("./ja");
    const empty = Object.keys(ko).filter((k) => ko[k].trim() === "" && ja[k] !== "");
    expect(empty).toEqual([]);
  });
});

describe("ko のプレースホルダの食い違い（en 側が変わって訳が追いつく前）", () => {
  it("食い違う訳は en を使い、一致する訳と ja はそのまま使う", async () => {
    const { pickTranslation } = await import("./index");
    expect(pickTranslation("ko", "{n}개", "{count} items")).toBe("{count} items");
    expect(pickTranslation("ko", "{count}개", "{count} items")).toBe("{count}개");
    // ja は意図して en と違うプレースホルダを持つキーがあるので対象外
    expect(pickTranslation("ja", "{shortcut} / {shortcutYen}", "{shortcut}")).toBe("{shortcut} / {shortcutYen}");
    expect(pickTranslation("ko", undefined, "Save")).toBe("Save");
    expect(pickTranslation("ko", "저장", undefined)).toBe("저장");
  });
});
