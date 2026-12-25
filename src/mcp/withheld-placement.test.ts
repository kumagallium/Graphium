// 控えを置ける場所と、エスケープや飾りで形が変わった題の伏せ方の回帰テスト。
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { buildIndexEntry, INDEX_SCHEMA_VERSION } from "../features/navigation/index-file";
import type { GraphiumDocument } from "../lib/document-types";
import {
  hiddenRefs,
  maskHiddenText,
  placeholdersWellPlaced,
  restoredTextShows,
  withheldCitations,
  withholdBlockMentions,
  withoutHiddenRefs,
} from "./trashed-links";

const NOW = "2026-12-01T00:00:00.000Z";
let root: string;
const originalRoot = process.env.GRAPHIUM_ROOT;

const text = (value: string, styles: Record<string, unknown> = {}) => ({ type: "text", text: value, styles });
const para = (...content: unknown[]) => ({ id: "b", type: "paragraph", props: {}, content, children: [] });
const doc = (title: string, blocks: unknown[], extra: Record<string, unknown> = {}) =>
  ({
    version: 6,
    title,
    pages: [{ id: "main", title, blocks, labels: {}, provLinks: [], knowledgeLinks: [] }],
    createdAt: NOW,
    modifiedAt: NOW,
    ...extra,
  }) as unknown as GraphiumDocument;

/** 題を指定した「参照しない」のノートを置く */
function exclude(...titles: string[]) {
  const entries = titles.map((title, i) => {
    const note = doc(title, [para(text("x"))]);
    writeFileSync(join(root, "notes", `ex-${i}.json`), JSON.stringify(note));
    return buildIndexEntry(`ex-${i}`, note);
  });
  writeFileSync(
    join(root, "appdata", "note-index.json"),
    JSON.stringify({ version: INDEX_SCHEMA_VERSION, updatedAt: NOW, notes: entries }),
  );
  writeFileSync(
    join(root, "appdata", "ai-trust.json"),
    JSON.stringify({ version: 1, folders: {}, media: {}, notes: Object.fromEntries(entries.map((e) => [e.noteId, "excluded"])) }),
  );
  return hiddenRefs(root);
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "mcp-placement-"));
  process.env.GRAPHIUM_ROOT = root;
  for (const d of ["notes", "wiki", "appdata"]) mkdirSync(join(root, d), { recursive: true });
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
  if (originalRoot === undefined) delete process.env.GRAPHIUM_ROOT;
  else process.env.GRAPHIUM_ROOT = originalRoot;
});

const M = "@{withheld-1}";
const C = "[[source:withheld-1]]";

describe("控えを置ける場所", () => {
  it.each(
    [M, C].flatMap((p) => [
      `参考 ${p} を見た。`,
      `光で育つ。${p}`,
      p,
      `**${p}** の条件。`,
      `詳しくは（${p}）と (${p})。`,
      `### ${p}`,
      `- ${p}`,
      `- [ ] ${p}`,
      `| 資料 | 内容 |\n|---|---|\n| ${p} | 条件 |`,
      `> ${p} の条件。`,
      `10<sup>5</sup> 個。${p}`,
      `文。[[source:live-1]]${p}`,
    ]),
  )("ふつうの置き方は通す: %s", (body) => {
    expect(placeholdersWellPlaced(body, [])).toBe(true);
  });

  it.each(
    [M, C].flatMap((p) => [
      `[[${p}`,
      `[[[${p}]`,
      `[${p}]`,
      `\`${p}\``,
      `$x ${p} y$`,
      `<sup>${p}</sup>`,
      `<sup> ${p} </sup>`,
      `[x](https://ok.example/ ${p})`,
      `[[source:live-1|?|${p}]]`,
      `${p}&amp;`,
      `a_${p}`,
      `\`\`\`\n${p}\n\`\`\``,
    ]),
  )("記法の中や記法に接する置き方は断る: %s", (body) => {
    expect(placeholdersWellPlaced(body, [])).toBe(false);
  });

  it("配った本文と同じ行は通す", () => {
    const line = `式 $x$${C}`;
    expect(placeholdersWellPlaced(line, [])).toBe(false);
    expect(placeholdersWellPlaced(line, [`## 定義\n${line}`])).toBe(true);
  });
});

describe("形が変わる題と戻し方", () => {
  const shows = (restored: string, plain: string, secrets: string[]) => {
    const of = (value: string) => doc("t", [para(text(value))], { wikiMeta: { kind: "topic" } });
    return restoredTextShows(of(restored), of(plain), root, hiddenRefs(root), secrets);
  };

  it("1 文字の題がただの文字になって残る戻し方は止める", () => {
    exclude("Щ");
    expect(shows("a [[Щ", "a [[", ["Щ"])).toBe(true);
  });

  it("別の短い題で途中だけ欠けた題が残らない", () => {
    const hidden = exclude("Э", "QЭ@ЭЩЭЖ=ЖЖ");
    expect(shows("QЭЩЭЖ=ЖЖ", "", ["QЭ@ЭЩЭЖ=ЖЖ"])).toBe(true);
    expect(maskHiddenText("表 [[QЭ@ЭЩЭЖ=ЖЖ]] と $@QЭ@ЭЩЭЖ=ЖЖ$", hidden)).not.toMatch(/[QЩЖ]/);
  });

  it("実体参照を含む題は、展開された本文でも伏せる", () => {
    const hidden = exclude("ЩQЖЭ&amp;Q");
    const page = doc("t", [para(text("(@🤖 ЩQЖЭ&Q)"))], { wikiMeta: { kind: "topic" } });
    expect(JSON.stringify(withoutHiddenRefs(page, root, hidden).pages)).not.toMatch(/[ЩЖЭ]/);
  });

  it("空白の種類が変わった形・記号をエスケープした形も配らない", () => {
    const hidden = exclude("Э　Q", "ЭЩ_Щ");
    const { body } = withheldCitations("前 [[source:live-1|?|@Э Q]] と @ЭЩ\\_Щ の条件。", hidden);
    expect(body).not.toMatch(/[ЭЩ]/);
  });

  it("]] を含む題の [[題]] は配らない", () => {
    const hidden = exclude("ЖЖ]]");
    expect(withheldCitations("古い記録は [[ЖЖ]]]] にある。", hidden).body).toBe("古い記録は  にある。");
  });

  it("清書に渡すブロックは、文字に直す前に控えにするか落とす", () => {
    const hidden = exclude("ЖЖ]]", "ЭЩ_Щ");
    const held: string[] = [];
    const blocks = withholdBlockMentions(
      [para(text("詳しくは "), text("@ЖЖ]]", { textColor: "blue" }), text(" と "), text("@ЭЩ_Щ"), text("。"))],
      hidden,
      (hit) => `@{withheld-${held.push(hit)}}`,
    );
    expect(held).toEqual(["@ЭЩ_Щ"]);
    expect(blocks[0].content.map((c: { text: string }) => c.text).join("")).toBe("詳しくは  と @{withheld-1}。");
  });

  it("相手を落として注記だけになった References の行は、行ごと落とす", () => {
    const hidden = exclude("SECRET_REF");
    const item = { ...para(text("@SECRET_REF"), text("（読んだ資料。今の本文では引用していない）")), type: "bulletListItem" };
    const page = doc("t", [item], { wikiMeta: { kind: "topic" } });
    expect(withoutHiddenRefs(page, root, hidden).pages[0].blocks).toEqual([]);
  });
});

describe("配る文と読み出しの残り", () => {
  it.each(["QZ]]ЖЖ", "ЖЖ]]", "QZ]]", "a]]b**Ж**"])("]] を含む題は、壊れた形で残っても伏せる: %s", (title) => {
    const hidden = exclude(title);
    const cut = title.indexOf("]]");
    const broken = (title.slice(0, cut) + title.slice(cut + 2)).replace(/\*/g, "");
    expect(maskHiddenText(`文。${broken}⟦P:0⟧]]`, hidden)).toBe("文。");
    expect(maskHiddenText(`文。[[${title} の続き`, hidden)).not.toContain(title);
  });

  it("隠したノートの ID は、ただの文字でも配らない", () => {
    const id = "0f8b6a3e-1c2d-4e5f-8a9b-0c1d2e3f4a5b";
    const note = doc("SECRET", [para(text("x"))]);
    exclude("x");
    writeFileSync(join(root, "notes", `${id}.json`), JSON.stringify(note));
    writeFileSync(join(root, "appdata", "ai-trust.json"), JSON.stringify({ version: 1, folders: {}, media: {}, notes: { [id]: "excluded" } }));
    const hidden = hiddenRefs(root);
    const other = "11111111-2222-3333-4444-555555555555";
    expect(maskHiddenText(`元は ${id} と ${other}。`, hidden)).toBe(`元は  と ${other}。`);
    expect(withheldCitations(`元は ${id}。`, hidden).body).toBe("元は 。");
  });

  it.each([M, C])("詰めた表のセルの区切りに接する置き方は通す: %s", (p) => {
    expect(placeholdersWellPlaced(`|資料|内容|\n|---|---|\n|${p}|条件|`, [])).toBe(true);
    expect(placeholdersWellPlaced(`条件|${p}|`, [])).toBe(false);
  });
});
