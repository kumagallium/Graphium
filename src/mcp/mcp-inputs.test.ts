// MCP の入力と LLM の出力の形: 固まらないこと・表を自前のキーだけで引くこと
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { nameLooksLikeUrl } from "../lib/mcp-tool-guard";
import { buildSourceBackedWikiDocument } from "../features/wiki/wiki-service";
import { redactSecrets } from "../server/services/mcp";
import { splitNumericText } from "../server/services/frame-number";
import { markdownToBlocks } from "./markdown-to-blocks";
import { placeholdersWellPlaced, unplant } from "./trashed-links";
import { cleanOfferName } from "./material-offer";
import { guessMimeType } from "./media-tools";
import { registerAllTools } from "./register-all";
import { planTopicWrites } from "./topic-tools";

const within = (ms: number, label: string, run: () => unknown) => {
  const t = performance.now();
  run();
  expect(performance.now() - t, label).toBeLessThan(ms);
};

describe("長い並びで固まらない", () => {
  const n = 160_000;
  it("Markdown の見出し・リンクの開き・数式の開き", () => {
    for (const body of [
      `# x${" ".repeat(n)}y`,
      `# ${"\u3000".repeat(n)}`,
      "[".repeat(n),
      `${"[a](".repeat(n / 4)}`,
      "\\[ ".repeat(n / 4),
      "\\( ".repeat(n / 4),
    ]) {
      within(2000, body.slice(0, 8), () => markdownToBlocks(body));
    }
  });

  it("素材の名前・手順以外の短い部品", () => {
    within(3000, "offer", () => cleanOfferName(`a${".".repeat(n)}b`));
    within(3000, "tool name", () => nameLooksLikeUrl("A".repeat(n)));
    within(3000, "number", () => splitNumericText(`${" ".repeat(n)}x`));
    within(3000, "redact", () => redactSecrets("a.".repeat(n / 2)));
    within(3000, "redact url", () => redactSecrets("http://".repeat(n / 7)));
  });

  it("結果は変わらない", () => {
    expect(cleanOfferName("report. . .")).toBe("report");
    expect(nameLooksLikeUrl("imageURLList")).toBe(true);
    expect(splitNumericText("<= 650 K")).toEqual({ value: 650, unit: "K", comparator: "le" });
    expect(redactSecrets("https://user:pw@host/p?q=1 http://a.example")).toBe("https://…@host/p?… http://a.example");
  });
});

describe("道具の引数の掃除と回答ページの組み立て", () => {
  const n = 400_000;
  const rep = (u: string) => u.repeat(Math.ceil(n / u.length));

  it("控えの形を落とす 3 本の置換は、閉じの無い並びで固まらない", () => {
    for (const s of [rep("[[source:a|"), rep("[[claim: withheld-1"), rep("[[source:withheld-1"), rep("@{withheld-1")]) {
      within(2000, s.slice(0, 16), () => unplant(s));
    }
    expect(unplant("a [[source:withheld-1]] b [[claim: withheld-2 x]] c @{withheld-3} d [[source:n1|[3]]]")).toBe(
      "a  b  c  d [[source:n1|[3]]]",
    );
    expect(unplant("[[claim: withheld-1 [[claim: withheld-2]] e")).toBe(" e");
  });

  it("控えを何万行にも置いた形は、読み切らずに断る", () => {
    within(3000, "placement", () => expect(placeholdersWellPlaced("あ @{withheld-1} い\n".repeat(100_000), [])).toBe(false));
    expect(placeholdersWellPlaced("あ @{withheld-1} い\n".repeat(100), [])).toBe(true);
  });

  it("回答の見出し・括弧・数式の開きが並んでも固まらない", () => {
    for (const answer of [`## x${" ".repeat(n)}y`, rep("["), rep("[["), rep("\\( "), rep("\\[ ")]) {
      within(3000, answer.slice(0, 8), () =>
        buildSourceBackedWikiDocument("answer", "t", answer, [], null, []),
      );
    }
  });
});

describe("表は自前のキーだけで引く", () => {
  it("拡張子が __proto__・constructor でも MIME は文字列", () => {
    for (const name of ["a.__proto__", "a.constructor", "a.toString"]) {
      expect(guessMimeType(name)).toBe("application/octet-stream");
    }
  });

  it("トピックの題が __proto__・constructor でも、種類に表の外の値を入れない", () => {
    const root = mkdtempSync(join(tmpdir(), "mcp-inputs-"));
    try {
      const plan = planTopicWrites(
        JSON.stringify({ update: [], create: ["__proto__", "constructor", "toString"] }),
        [],
        [],
        "note-a",
        root,
      );
      expect(plan.ok).toBe(true);
      if (!plan.ok) return;
      expect(plan.items.length).toBeGreaterThan(0);
      for (const item of plan.items) expect(item.type).toBeUndefined();
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("道具の引数の長さの上限", () => {
  it("上限を超えた文字列・配列は、道具を動かす前に断る", async () => {
    const server = new McpServer({ name: "t", version: "0" });
    registerAllTools(server, {});
    const [a, b] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "t", version: "0" });
    await server.connect(a);
    await client.connect(b);
    for (const [name, args] of [
      ["search_notes", { query: "a".repeat(2001) }],
      ["get_note", { noteId: "a".repeat(501) }],
      ["merge_topics", { keepId: "a", absorbIds: Array.from({ length: 1001 }, () => "b"), body: "x" }],
    ] as const) {
      const result = await client.callTool({ name, arguments: args });
      expect(result.isError, name).toBe(true);
      expect(JSON.stringify(result.content), name).toContain("-32602");
    }
    await client.close();
  });
});
