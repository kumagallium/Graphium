// ナレッジのページを外の AI に渡す形にするときの回帰テスト。
// 書き直しに渡す本文の控え（外した相手の引用と「@題」）が元に戻ることと、
// 確認の手間がページの件数に比例して増えないことを固定する。一時フォルダの vault だけを使う。

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import * as fs from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { verifyCitationPassages } from "../features/wiki/wiki-service";
import { buildIndexEntry, INDEX_SCHEMA_VERSION } from "../features/navigation/index-file";
import type { GraphiumDocument } from "../lib/document-types";
import { hiddenRefs, withheldCitations, withoutHiddenRefs } from "./trashed-links";

vi.mock("node:fs", async (importOriginal) => {
  const real = await importOriginal<typeof import("node:fs")>();
  return { ...real, readdirSync: vi.fn(real.readdirSync) };
});

const NOW = "2026-12-01T00:00:00.000Z";

let root: string;
const originalRoot = process.env.GRAPHIUM_ROOT;

function doc(title: string, extra: Record<string, unknown> = {}): GraphiumDocument {
  return {
    version: 6,
    title,
    pages: [
      {
        id: "main",
        title,
        blocks: [{ id: "b", type: "paragraph", props: {}, content: [{ type: "text", text: "@外した題 を参照", styles: {} }], children: [] }],
        labels: {},
        provLinks: [],
        knowledgeLinks: [],
      },
    ],
    createdAt: NOW,
    modifiedAt: NOW,
    ...extra,
  } as unknown as GraphiumDocument;
}

function writeVault(docs: Record<string, GraphiumDocument>, excluded: string[]) {
  const entries = Object.entries(docs).map(([id, d]) => {
    writeFileSync(join(root, "notes", `${id}.json`), JSON.stringify(d));
    return buildIndexEntry(id, d);
  });
  writeFileSync(join(root, "appdata", "note-index.json"), JSON.stringify({ version: INDEX_SCHEMA_VERSION, updatedAt: NOW, notes: entries }));
  writeFileSync(
    join(root, "appdata", "ai-trust.json"),
    JSON.stringify({ version: 1, folders: {}, media: {}, notes: Object.fromEntries(excluded.map((id) => [id, "excluded"])) }),
  );
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "mcp-hidden-pages-"));
  process.env.GRAPHIUM_ROOT = root;
  for (const d of ["notes", "wiki", "appdata"]) mkdirSync(join(root, d), { recursive: true });
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
  if (originalRoot === undefined) delete process.env.GRAPHIUM_ROOT;
  else process.env.GRAPHIUM_ROOT = originalRoot;
});

describe("書き直しに渡す本文の控え", () => {
  const body = [
    "参考 @外した題 と @生きた題 を見た。",
    "光で育つ。[[source:live-1|光で育つことを確かめた]]",
    "暗所では育たない。[[source:excl-1|暗所では育たないことを確かめた]]",
  ].join("\n");
  const setup = () =>
    writeVault({ "live-1": doc("生きた題"), "excl-1": doc("外した題") }, ["excl-1"]);

  it("外した相手の ID・題・一節を渡さない", () => {
    setup();
    const held = withheldCitations(body, hiddenRefs(root));
    expect(held.body).not.toMatch(/excl-1|外した題|暗所では育たないことを確かめた/);
    expect(held.body).toContain("@生きた題");
    expect(held.body).toContain("[[source:live-1|光で育つことを確かめた]]");
  });

  it("そのまま返せば元の本文になる", () => {
    setup();
    const held = withheldCitations(body, hiddenRefs(root));
    expect(held.restore(held.body)).toBe(body);
  });

  it("控えに一節や空白が足されても、元の引用が残る", () => {
    setup();
    const held = withheldCitations(body, hiddenRefs(root));
    const citation = /\[\[source:(withheld-\d+)\]\]/.exec(held.body)![1];
    for (const written of [`[[source:${citation}|足された一節]]`, `[[source: ${citation}]]`, `[[source:${citation}|?|足された一節]]`]) {
      const next = held.restore(held.body.replace(`[[source:${citation}]]`, written));
      const checked = verifyCitationPassages(body, next, { id: "live-1", text: "光で育つことを確かめた" });
      expect(checked.body).toContain("[[source:excl-1|暗所では育たないことを確かめた]]");
      expect(checked.unverified).toEqual([]);
    }
  });

  it("配ったあとに外す相手が増えても、控えは同じ文字に戻る", () => {
    setup();
    const given = withheldCitations(body, hiddenRefs(root)).body;
    writeVault({ "live-1": doc("生きた題"), "excl-1": doc("外した題") }, ["excl-1", "live-1"]);
    expect(withheldCitations(body, hiddenRefs(root)).restore(given)).toBe(body);
  });
});

describe("ページの件数が多いとき", () => {
  it("ページ 1 件ごとにフォルダの一覧を読み直さない", () => {
    const pages = Object.fromEntries(
      Array.from({ length: 30 }, (_, i) => [`page-${i}`, doc(`知見 ${i}`, { source: "ai", wikiMeta: { kind: "claim", derivedFromNotes: [] } })]),
    );
    writeVault({ ...pages, "excl-1": doc("外した題") }, ["excl-1"]);
    vi.mocked(fs.readdirSync).mockClear();
    for (const page of Object.values(pages)) {
      expect(JSON.stringify(withoutHiddenRefs(page, root))).not.toContain("外した題");
    }
    // notes と wiki の一覧を、最初の 1 回ずつ
    expect(vi.mocked(fs.readdirSync).mock.calls.length).toBeLessThanOrEqual(2);
  });
});

describe("ID だけを持つ欄", () => {
  const python = (fileIds: string[]) =>
    JSON.stringify({
      v: 1,
      ranAt: NOW,
      codeSha256: "a".repeat(64),
      runtime: "pyodide 0.26.0",
      stdout: "",
      stderr: "",
      repr: "",
      error: "",
      packages: [],
      images: fileIds.map((fileId) => ({ fileId, width: 1, height: 1 })),
    });
  const block = (type: string, props: Record<string, unknown>) => ({ id: type, type, props, children: [] });

  it("外した相手の ID を写しから落とし、生きた相手の ID は残す", () => {
    const ids = ["excl-1", "live-1"];
    const files = ["gone-file", "live-file"];
    const target = doc("知見", {
      source: "ai",
      wikiMeta: {
        kind: "claim",
        derivedFromNotes: ids,
        reconciledWith: ids,
        procedureContext: { derivedFromNotes: ids },
        decisionFrame: { triggerClaimIds: ids, rationaleRuleIds: ids, outcomeClaimIds: ids, action: "a", rationale: null, reviewState: "confirmed" },
      },
      documentProvenance: {
        agents: [],
        activities: [],
        revisions: [{ id: "r", summary: { paperInputs: files.map((sourceFileId) => ({ blockId: "b", sourceFileId })) } }],
      },
    });
    target.pages[0].blocks = [
      block("meetingTranscript", { minutesNoteId: "excl-1", memoNoteIds: JSON.stringify(ids) }),
      block("mcpApp", { htmlFileId: "gone-file" }),
      block("python", { output: python(files) }),
    ];
    (target.pages[0] as { indexTables?: unknown }).indexTables = { t: { 行1: "excl-1", 行2: "live-1" } };
    writeVault({ "live-1": doc("生きた題"), "excl-1": doc("外した題") }, ["excl-1"]);
    writeFileSync(
      join(root, "appdata", "media-index.json"),
      JSON.stringify({ version: 1, updatedAt: NOW, media: [{ fileId: "gone-file", type: "image", name: "g", deletedAt: NOW, archivedAt: NOW, usedIn: [] }] }),
    );

    const before = JSON.stringify(target);
    const shown = JSON.stringify(withoutHiddenRefs(target, root));
    expect(shown).not.toMatch(/excl-1|gone-file/);
    expect(shown).toContain("live-1");
    expect(shown).toContain("live-file");
    // 元の文書は書き換えない
    expect(JSON.stringify(target)).toBe(before);
  });
});
