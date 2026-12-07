// 固定値: 13 手順のグラフ（prov-generator/generator.ts の generateProvDocument）
//
// 本番の呼び出し元: アプリのノート書き出し（src/note-app.tsx:5557）・一括書き出し・MCP の export_prov
// （src/mcp/export-prov.ts:76）はいずれも先頭ページを pageToGeneratorInput に通し、
// documentProvenance を足して渡す。

import { describe, it } from "vitest";
import { generateProvDocument } from "../../../features/prov-generator/generator";
import { pageToGeneratorInput } from "../../../features/prov-generator/page-input";
import { buildCorpus, docsOf } from "../corpus";
import { byRoute, capture, expectGolden, useFixedClock, registerGoldenFileCheck } from "./golden-helpers";

useFixedClock();
const corpus = buildCorpus();

const build = (doc: Parameters<typeof pageToGeneratorInput>[0] extends never ? never : any) => {
  const page = doc.pages?.[0];
  if (!page) return null;
  return generateProvDocument({ ...pageToGeneratorInput(page), documentProvenance: doc.documentProvenance });
};

describe("固定値: generateProvDocument", () => {
  const app = docsOf(corpus, "app");
  const raw = docsOf(corpus, "raw");
  it.each(app.map((c, i) => [c.id, i] as const))("%s", async (id, i) => {
    await expectGolden("generator", id, byRoute(capture(() => build(app[i].doc)), capture(() => build(raw[i].doc))));
  });
});

registerGoldenFileCheck(["generator"]);
