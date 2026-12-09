// ブロックの props の定義（名前・既定値・取りうる値・型）を固定する（D-12）。
//
// 古い版のアプリは、知らない props・知らない値を読み込みで落とし、保存で消す。v0.195.0 より後に足した
// 保存の形は、文書の版の番号を 7 にして古い版で読むだけにする（lib/document-required-level.ts の LEVEL_7_FEATURES）。
// ここが落ちたら、ブロックの props を足した・変えたということ。**LEVEL_7_FEATURES を見直すこと**
// （足した props を含むノートを古い版が消すなら表に足す）。見直したら、固定値を更新する:
//   UPDATE_BLOCK_PROPS=1 pnpm vitest run src/blocks/block-props.snapshot.test.ts
import { describe, expect, it, vi } from "vitest";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

// registry は pdf-viewer 経由で react-pdf（canvas 前提）を読み込むので、描画まわりだけモックする（registry.test.ts と同じ）
vi.mock("react-pdf", () => ({
  Document: () => null,
  Page: () => null,
  pdfjs: { GlobalWorkerOptions: {} },
}));
vi.mock("../lib/pdfjs-config", () => ({}));

import { defaultBlockSpecs } from "@blocknote/core";
import { customBlockEntries } from "./registry";
import { extraCoreBlockSpecs } from "./core-extra";
import { CHART_TYPES } from "./chart/chart-config";

const FIXTURE = join(__dirname, "block-props.snapshot.json");

type PropDef = { default?: unknown; values?: unknown; type?: unknown };
const serialize = (propSchema: Record<string, PropDef> | undefined) =>
  Object.fromEntries(
    Object.entries(propSchema ?? {})
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, v]) => [k, { default: v.default ?? null, values: v.values ?? null, type: v.type ?? null }]),
  );

function currentSchema() {
  const blocks: Record<string, unknown> = {};
  for (const e of customBlockEntries) {
    const spec = typeof e.spec === "function" ? e.spec() : e.spec;
    blocks[e.type] = { content: spec?.config?.content ?? null, props: serialize(spec?.config?.propSchema) };
  }
  for (const [k, s] of Object.entries({ ...defaultBlockSpecs, ...extraCoreBlockSpecs }) as [string, { config?: { content?: unknown; propSchema?: Record<string, PropDef> } }][]) {
    blocks[`std:${k}`] = { content: s.config?.content ?? null, props: serialize(s.config?.propSchema) };
  }
  const sorted = Object.fromEntries(Object.entries(blocks).sort(([a], [b]) => a.localeCompare(b)));
  return { blocks: sorted, chartTypes: [...CHART_TYPES] };
}

describe("ブロックの props の定義（固定値）", () => {
  it("今の定義が固定値と同じ（違ったら LEVEL_7_FEATURES を見直してから固定値を更新する）", () => {
    const now = currentSchema();
    if (process.env.UPDATE_BLOCK_PROPS === "1") {
      writeFileSync(FIXTURE, JSON.stringify(now, null, 1) + "\n");
      return;
    }
    const fixed = JSON.parse(readFileSync(FIXTURE, "utf8"));
    expect(
      now,
      "ブロックの props（またはグラフの種類）が変わった。古い版で消える形なら lib/document-required-level.ts の LEVEL_7_FEATURES に足し、" +
        "そのあと UPDATE_BLOCK_PROPS=1 で固定値を更新する",
    ).toEqual(fixed);
  });
});
