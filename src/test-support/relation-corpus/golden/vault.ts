// MCP が読む vault（一時フォルダ）に、見本の束を書き出す
//
// 本番のデータフォルダは触らない。`GRAPHIUM_ROOT` を一時フォルダに向けてから MCP の道具を呼ぶ。
// ノート本体は「保存されたまま」（raw）で置く（MCP は読み込み時の移行を通さない）。
// 索引は、アプリが移行済みの文書から作る形（buildCorpus の noteIndex）で置く。

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createGraphiumMcpServer } from "../../../mcp/create-server";
import { registerReadTools } from "../../../mcp/read-tools";
import { registerTools } from "../../../mcp/tools";
import { resetMediaIndexCache } from "../../../mcp/sources";
import { resetSearchIndex } from "../../../mcp/search";
import type { Corpus } from "../corpus";

export type Vault = {
  root: string;
  callTool: (name: string, args: Record<string, unknown>) => Promise<unknown>;
  close: () => Promise<void>;
};

const write = (path: string, value: unknown) => writeFileSync(path, JSON.stringify(value), "utf8");

/** 見本の束を一時フォルダに書き、そこを指す MCP クライアントを返す */
export async function openVault(corpus: Corpus): Promise<Vault> {
  const root = mkdtempSync(join(tmpdir(), "relation-golden-"));
  for (const d of ["notes", "wiki", "appdata"]) mkdirSync(join(root, d), { recursive: true });
  for (const c of corpus.raw) write(join(root, c.dir, `${c.id}.json`), c.doc);
  write(join(root, "appdata", "note-index.json"), corpus.noteIndex);
  write(join(root, "appdata", "media-index.json"), corpus.mediaIndex);
  write(join(root, "appdata", "captures.json"), corpus.captureIndex);

  const previous = process.env.GRAPHIUM_ROOT;
  const previousNotes = process.env.GRAPHIUM_NOTES_DIR;
  process.env.GRAPHIUM_ROOT = root;
  delete process.env.GRAPHIUM_NOTES_DIR;
  resetSearchIndex();
  resetMediaIndexCache();

  const server = createGraphiumMcpServer("0.0.0-golden");
  // 本番の index.ts の main() と同じ登録（このテストが呼ぶ読む道具だけ）
  registerTools(server);
  registerReadTools(server);
  const client = new Client({ name: "golden-client", version: "0.0.0" });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);

  return {
    root,
    async callTool(name, args) {
      const res = (await client.callTool({ name, arguments: args })) as {
        content?: { type: string; text?: string }[];
        isError?: boolean;
      };
      return res.content?.map((p) => p.text ?? "").join("\n") ?? "";
    },
    async close() {
      await client.close();
      resetSearchIndex();
      resetMediaIndexCache();
      if (previous === undefined) delete process.env.GRAPHIUM_ROOT;
      else process.env.GRAPHIUM_ROOT = previous;
      if (previousNotes !== undefined) process.env.GRAPHIUM_NOTES_DIR = previousNotes;
      rmSync(root, { recursive: true, force: true });
    },
  };
}

/**
 * JSON の文字列なら読んで返す（そうでなければ文字列のまま）。
 * MCP の返り値の末尾に付く注意書き（injection-guard.ts。資料の中の指示に従わないための固定文）は外す
 */
export function maybeJson(text: unknown): unknown {
  if (typeof text !== "string") return text;
  const guardAt = text.indexOf("\n【注意】");
  const body = guardAt >= 0 ? text.slice(0, guardAt) : text;
  try {
    return JSON.parse(body);
  } catch {
    return text;
  }
}
