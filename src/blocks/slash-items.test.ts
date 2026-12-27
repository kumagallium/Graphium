// スラッシュメニュー項目の一覧（blocks/slash-items）の回帰ガード
//
// SidePeek はメインエディタの並行実装で、項目の一覧を別々に書いていた頃は
// メインにだけ足された項目がピークに出なかった（チャートをピークで作れなかった）。
// 一覧を blocks/slash-items の 1 か所にまとめ、両方がそこから取ることで防いでいる。
// このテストは「一覧の中身」と「両方がその一覧を使っていること」を確かめる。
// 一覧に置けない「新しいノート」は、両方が同じ組み立てで並べていることを確かめる。

import { describe, it, expect, vi, afterEach } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const platform = vi.hoisted(() => ({ tauri: false, viewer: false }));
vi.mock("../lib/viewer-window", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/viewer-window")>()),
  getViewerTarget: () => (platform.viewer ? { kind: "note", id: "n1" } : null),
}));
vi.mock("../lib/platform", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/platform")>()),
  isTauri: () => platform.tauri,
}));

import {
  getCommonSlashMenuItems,
  getMainEditorOnlySlashMenuItems,
  getSlashMenuFront,
  getSlashMenuGroupOrder,
} from "./slash-items";
import { BlockNoteEditor } from "@blocknote/core";
import { filterSlashMenuItems } from "../base/slash-menu-merge";
import { assembleSlashItems, getDefaultSlashItems } from "../base/slash-menu-assemble";
import { DEFAULT_MEDIA_SLASH_KEYS } from "../features/asset-browser/slash-menu-items";
import { parseChartBlockConfig } from "./chart/chart-config";
import { chartSlashItem } from "./chart";
import { diagramSlashItem } from "./diagram";
import { htmlPreviewSlashItem } from "./html-preview";
import { sharedCitationSlashItem } from "./shared-citation";
import { meetingTranscriptSlashItem } from "./meeting-transcript";
import { getCiteSlashMenuItems } from "../features/cite-picker/slash-menu-items";
import { getTemplateSlashMenuItem } from "../features/template/slash-menu-item";
import { getMediaSlashMenuItems } from "../features/asset-browser/slash-menu-items";
import { getLocale, syncLocale, t } from "../i18n";
import { getBlockNoteDictionary } from "../base/blocknote-dictionary";

const titles = (items: { title: string }[]) => items.map((item) => item.title);

afterEach(() => {
  platform.tauri = false;
  platform.viewer = false;
});

describe("getCommonSlashMenuItems", () => {
  it("録音の項目はメインの画面だけに出る（別ウィンドウには出さない）", () => {
    platform.tauri = true;
    expect(getCommonSlashMenuItems({ includeCite: false })).toContain(meetingTranscriptSlashItem);
    platform.viewer = true;
    const items = getCommonSlashMenuItems({ includeCite: false });
    expect(items).not.toContain(meetingTranscriptSlashItem);
    // ほかの項目は変わらない
    expect(items).toContain(sharedCitationSlashItem);
  });

  it("チャートはどのエディタでも出る（SidePeek でも作れる）", () => {
    expect(getCommonSlashMenuItems({ includeCite: false })).toContain(chartSlashItem);
    expect(getCommonSlashMenuItems({ includeCite: true })).toContain(chartSlashItem);
  });

  it("図（Mermaid）はどのエディタでも出る", () => {
    expect(getCommonSlashMenuItems({ includeCite: false })).toContain(diagramSlashItem);
    expect(getCommonSlashMenuItems({ includeCite: true })).toContain(diagramSlashItem);
  });

  it("HTML の画面はどのエディタでも出る", () => {
    expect(getCommonSlashMenuItems({ includeCite: false })).toContain(htmlPreviewSlashItem);
    expect(getCommonSlashMenuItems({ includeCite: true })).toContain(htmlPreviewSlashItem);
  });

  it("テンプレートはどのエディタでも出る（受け口がエディタ単位なので SidePeek でも挿せる）", () => {
    const templateTitle = getTemplateSlashMenuItem().title;
    expect(titles(getCommonSlashMenuItems({ includeCite: false }))).toContain(templateTitle);
    expect(titles(getCommonSlashMenuItems({ includeCite: true }))).toContain(templateTitle);
  });

  it("ノート・wiki の引用は includeCite のときだけ出る", () => {
    const citeTitles = titles(getCiteSlashMenuItems());
    expect(citeTitles.length).toBeGreaterThan(0);
    const withCite = titles(getCommonSlashMenuItems({ includeCite: true }));
    const withoutCite = titles(getCommonSlashMenuItems({ includeCite: false }));
    for (const title of citeTitles) {
      expect(withCite).toContain(title);
      expect(withoutCite).not.toContain(title);
    }
  });

  it("共有ライブラリの引用はデスクトップ版だけで出る", () => {
    expect(getCommonSlashMenuItems({ includeCite: true })).not.toContain(sharedCitationSlashItem);
    platform.tauri = true;
    expect(getCommonSlashMenuItems({ includeCite: true })).toContain(sharedCitationSlashItem);
  });

  it("音声（/音声）はデスクトップ版の共通の一覧に出る（押されたエディタに準備中のブロックを置くだけなので SidePeek でも動く）", () => {
    expect(getCommonSlashMenuItems({ includeCite: true })).not.toContain(meetingTranscriptSlashItem);
    platform.tauri = true;
    expect(getCommonSlashMenuItems({ includeCite: true })).toContain(meetingTranscriptSlashItem);
    expect(getCommonSlashMenuItems({ includeCite: false })).toContain(meetingTranscriptSlashItem);
  });
});

describe("getMainEditorOnlySlashMenuItems", () => {
  it("メインに固定の受け口で動く項目だけを持つ（いまは無い）", () => {
    // テンプレート・音声は受け口をエディタ単位に直して
    // common へ移した
    expect(getMainEditorOnlySlashMenuItems()).toEqual([]);
    platform.tauri = true;
    expect(getMainEditorOnlySlashMenuItems()).toEqual([]);
  });

  it("共通の一覧には混ざらない（ピークで押すとメイン側に書き込むため）", () => {
    platform.tauri = true;
    const common = titles(getCommonSlashMenuItems({ includeCite: true }));
    for (const title of titles(getMainEditorOnlySlashMenuItems())) {
      expect(common).not.toContain(title);
    }
  });
});

// ── 構造ガード: エディタに渡す一覧は blocks/slash-items から取る ──

const SRC_DIR = fileURLToPath(new URL("..", import.meta.url));
const PROP = "extraSlashMenuItems={";
/**
 * エディタごとの記録先（linkStore・noteLinks）を閉じ込めた項目。blocks/slash-items に
 * 置けないので直接並べてよい。組み立ては block-link/new-note-slash-item.ts に一本化してあり、
 * メインも SidePeek も同じ変数名で並べる（下の「新しいノート」のガード）
 */
const ALLOWED_DIRECT_ITEMS = new Set(["newNoteSlashItem"]);
const MAIN_EDITOR_FILE = "note-app.tsx";
const SIDE_PEEK_FILE = "features/index-table/side-peek.tsx";
const LIST_FUNCTIONS = new Set(["getCommonSlashMenuItems", "getMainEditorOnlySlashMenuItems"]);

/** src 配下の .ts/.tsx を列挙する（テストとストーリーは除く） */
function collectSourceFiles(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      collectSourceFiles(path, out);
      continue;
    }
    if (!/\.tsx?$/.test(name)) continue;
    if (/\.(test|spec|stories)\.tsx?$/.test(name)) continue;
    out.push(path);
  }
  return out;
}

/** `extraSlashMenuItems={...}` の式の中身を、括弧の対応を見て取り出す */
function readPropExpressions(source: string): string[] {
  const out: string[] = [];
  let from = 0;
  for (;;) {
    const at = source.indexOf(PROP, from);
    if (at < 0) return out;
    const start = at + PROP.length;
    let depth = 1;
    let i = start;
    for (; i < source.length && depth > 0; i++) {
      if (source[i] === "{") depth++;
      else if (source[i] === "}") depth--;
    }
    out.push(source.slice(start, i - 1));
    from = i;
  }
}

function findSlashItemSites(): { file: string; expr: string }[] {
  const sites: { file: string; expr: string }[] = [];
  for (const file of collectSourceFiles(SRC_DIR)) {
    const source = readFileSync(file, "utf8");
    for (const expr of readPropExpressions(source)) {
      sites.push({ file: file.slice(SRC_DIR.length), expr });
    }
  }
  return sites;
}

describe("構造ガード", () => {
  const sites = findSlashItemSites();

  it("メインエディタと SidePeek の両方を見つけている", () => {
    // prop 名が変わってガードが空振りするのを防ぐ
    const files = sites.map((site) => site.file);
    expect(files).toContain(MAIN_EDITOR_FILE);
    expect(files).toContain(SIDE_PEEK_FILE);
  });

  it("どのエディタも共通の一覧を使う", () => {
    const missing = sites
      .filter((site) => !/\bcommonSlashItems\b|\bgetCommonSlashMenuItems\(/.test(site.expr))
      .map((site) => site.file);
    expect(missing, `blocks/slash-items の共通の一覧を使ってください: ${missing.join(", ")}`).toEqual([]);
  });

  it("個別の項目をエディタに直接並べていない", () => {
    // 直接並べると、その画面にだけ出る項目が生まれる（チャートの漏れと同じ形）
    const offenders: string[] = [];
    for (const site of sites) {
      for (const [name] of site.expr.matchAll(/\b\w+SlashItem\b/g)) {
        if (!ALLOWED_DIRECT_ITEMS.has(name)) offenders.push(`${site.file}: ${name}`);
      }
      for (const [name] of site.expr.matchAll(/\bget\w+SlashMenuItems?\b/g)) {
        if (!LIST_FUNCTIONS.has(name)) offenders.push(`${site.file}: ${name}()`);
      }
    }
    expect(
      offenders,
      "項目は blocks/slash-items の一覧に足してください" +
        "（どのエディタでも動くなら common、メインに固定の受け口なら main-only）: " +
        offenders.join(", "),
    ).toEqual([]);
  });

  it("メインエディタも SidePeek も、同じ並びの指定を渡す", () => {
    for (const file of [MAIN_EDITOR_FILE, SIDE_PEEK_FILE]) {
      const source = readFileSync(join(SRC_DIR, file), "utf8");
      expect(source, file).toContain("slashMenuGroupOrder={getSlashMenuGroupOrder}");
      expect(source, file).toContain("slashMenuFront={getSlashMenuFront}");
    }
  });

  it("「新しいノート」はメインにも SidePeek にも出る", () => {
    // 以前はメインにだけ並べていて、ピークでは作れなかった
    for (const file of [MAIN_EDITOR_FILE, SIDE_PEEK_FILE]) {
      const exprs = sites.filter((site) => site.file === file).map((site) => site.expr);
      expect(exprs.some((expr) => /\bnewNoteSlashItem\b/.test(expr)), file).toBe(true);
    }
  });

  it("「新しいノート」はどのエディタも同じ組み立て（buildNewNoteSlashItem）で作る", () => {
    // 手書きの項目を置くと、記録するもの（リンク・派生関係）がエディタごとにずれる
    const handWritten = [
      ...new Set(sites.filter((site) => /\bnewNoteSlashItem\b/.test(site.expr)).map((site) => site.file)),
    ].filter((file) => !/\bbuildNewNoteSlashItem\(/.test(readFileSync(join(SRC_DIR, file), "utf8")));
    expect(handWritten).toEqual([]);
  });
});

describe("getSlashMenuGroupOrder", () => {
  const initialLocale = getLocale();
  afterEach(() => syncLocale(initialLocale));

  it.each(["ja", "en"] as const)(
    "%s: 既定の並びを崩さず、ノートと既存の知見をメディアの後ろに差し込む",
    (locale) => {
      syncLocale(locale);
      const dict = getBlockNoteDictionary(locale).slash_menu;
      const order = getSlashMenuGroupOrder(dict);
      expect(order).toEqual([
        dict.heading.group,
        dict.paragraph.group,
        dict.table.group,
        dict.file.group,
        t("slashMenu.newNote.group"),
        t("cite.slashGroup"),
        dict.heading_4.group,
        dict.emoji.group,
      ]);
      // 並びの中に同じ名前が 2 回あると、同じ見出しが二度描かれる
      expect(new Set(order).size).toBe(order.length);
    },
  );

  it.each(["ja", "en"] as const)(
    "%s: 独自の項目は既定の項目と同じグループ名を持ち、同じ見出しの下に並ぶ（メディア・高度なブロック）",
    (locale) => {
      syncLocale(locale);
      const dict = getBlockNoteDictionary(locale).slash_menu;
      for (const item of getMediaSlashMenuItems()) {
        expect(item.group, item.title).toBe(dict.file.group);
      }
      expect(chartSlashItem.group).toBe(dict.table.group);
    },
  );
});

describe("スラッシュメニュー項目のアイコン", () => {
  it("どのエディタに出る項目も、既定の項目と同じくアイコンを持つ（無いと見出しと見分けが付かない）", () => {
    platform.tauri = true;
    for (const item of getCommonSlashMenuItems({ includeCite: true })) {
      expect(item.icon, item.title).toBeTruthy();
    }
  });
});

describe("メニューの並びと打って引ける言葉（日本語）", () => {
  const initialLocale = getLocale();
  afterEach(() => syncLocale(initialLocale));

  // エディタ（base/editor）が使うのと同じ組み立て関数に、ノートと同じ指定を渡す
  function menu() {
    syncLocale("ja");
    const editor = BlockNoteEditor.create({ dictionary: getBlockNoteDictionary("ja") });
    const defaults = getDefaultSlashItems(editor, DEFAULT_MEDIA_SLASH_KEYS);
    const extras = getCommonSlashMenuItems({ includeCite: false });
    const all: any[] = assembleSlashItems(editor, defaults, extras, getSlashMenuGroupOrder, getSlashMenuFront);
    return { all, count: defaults.length + extras.length };
  }
  const find = (query: string) => filterSlashMenuItems<any>(menu().all, query);
  const table = () => getBlockNoteDictionary("ja").slash_menu.table.title;

  it("見出し・表・画像・箇条書き・番号付き・数式の順で先頭に並ぶ。項目は減らない", () => {
    const { all, count } = menu();
    expect(all).toHaveLength(count);
    expect(all.slice(0, 8).map((item) => item.key)).toEqual([
      "heading",
      "heading_2",
      "heading_3",
      "table",
      "image",
      "bullet_list",
      "numbered_list",
      "math",
    ]);
  });

  it("「図」「ず」「しゃしん」で画像が、「表」「ひょう」で表が先頭に出る", () => {
    for (const query of ["図", "ず", "しゃしん"]) {
      expect(find(query)[0]?.key, query).toBe("image");
    }
    expect(find("図").map((item) => item.title)).toContain(diagramSlashItem.title);
    for (const query of ["表", "ひょう"]) {
      expect(find(query)[0]?.title, query).toBe(table());
    }
  });

  it("「/計算」の先頭は計算ブロック（数式ではない）", () => {
    expect(find("計算")[0]?.title).toBe(t("slash.calc"));
  });

  it("「散布」で選ぶと散布図で始まる。「グラフ」は今までどおり", () => {
    const inserted: any[] = [];
    const editor = {
      getTextCursorPosition: () => ({ block: { content: [] } }),
      insertBlocks: (blocks: any[]) => inserted.push(blocks[0]),
      removeBlocks: () => {},
    };
    for (const query of ["散布", "散布図", "scatter"]) {
      const item = find(query).find((i) => i.title === chartSlashItem.title)!;
      item.onItemClick(editor);
    }
    find("グラフ")[0].onItemClick(editor);
    expect(inserted.slice(0, 3).map((b) => parseChartBlockConfig(b.props.config).chartType)).toEqual([
      "scatter",
      "scatter",
      "scatter",
    ]);
    expect(inserted[3].props).toEqual({});
  });
});
