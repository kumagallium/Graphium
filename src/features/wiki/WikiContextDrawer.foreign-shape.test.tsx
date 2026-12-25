// @vitest-environment jsdom
// ナレッジの欄の型が違っても、ページの下の欄（構造・手順・世界照合など）が落ちない

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render } from "@testing-library/react";

vi.mock("react-pdf", () => ({ Document: () => null, Page: () => null, pdfjs: { GlobalWorkerOptions: {} } }));
vi.mock("react-pdf/dist/Page/TextLayer.css", () => ({}));
vi.mock("../../lib/pdfjs-config", () => ({}));
vi.mock("../../base/editor", () => ({ SandboxEditor: () => <div /> }));

import { LocaleProvider } from "../../i18n";
import { repairDocumentShape } from "../../lib/document-shape";
import { mutations } from "../../test-support/bad-values";
import { loadSettings, saveSettings } from "../settings/store";
import { WikiBanner, WikiContextDrawer } from "./WikiBanner";

const frameValue = { item: "温度", comparator: "eq", value: 800, unit: "K", span: "800 K" };

const SAMPLE = {
  kind: "claim",
  derivedFromNotes: ["n1"],
  derivedFromChats: [],
  generatedAt: "2026-01-01T00:00:00Z",
  generatedBy: { model: "m", version: "1" },
  derivedFromClaims: ["c1"],
  relatedAtoms: [{ atomId: "a1", relationType: "extends", citation: "c" }],
  backing: [{ source: "textbook", citation: "c", url: "https://example.com", internalClaimId: "c1" }],
  rebuttalConditions: ["r"],
  procedureContext: {
    derivedFromNotes: ["n1"],
    protocolFingerprint: "p",
    keyParameters: [{ name: "時間", value: "3h", necessity: "critical" }],
    keyTools: ["SPS"],
    validityRange: "v",
  },
  grounding: {
    validity: {
      score: 0.5,
      verdict: "weak",
      rationale: "r",
      sources: [{ kind: "distilled", ref: "ref", note: "n", url: "https://example.com" }],
      matchedKeywords: ["k"],
      checkedBy: "x",
      checkedAt: "2026-01-01T00:00:00Z",
      entryId: "e1",
    },
  },
  decisionFrame: {
    triggerClaimIds: ["c1"],
    action: "a",
    rationale: null,
    rationaleBy: "human",
    outcomeClaimIds: ["c2"],
    outcomeAssessment: null,
    reviewState: "inferred",
  },
  ruleFrame: { conditions: [frameValue], consequences: [frameValue], mechanism: "m", reviewState: "inferred" },
  observationFrame: { featureOfInterest: "f", conditions: [frameValue], results: [frameValue], reviewState: "extracted" },
  asterism: { typeSlug: "t", typeSlugBy: "human", evidenceIris: ["https://example.com/a"] },
};

const repaired = (wikiMeta: unknown) =>
  repairDocumentShape({ version: 6, title: "t", pages: [], source: "ai", wikiMeta: structuredClone(wikiMeta) })
    .wikiMeta as any;

beforeEach(() => {
  const settings = loadSettings();
  saveSettings({ ...settings, features: { ...settings.features, asterism: true } });
});
afterEach(() => {
  cleanup();
  localStorage.clear();
});

/** 描いて、折りたたみ（ボタン）を開く */
function renderAll(meta: any) {
  const view = render(
    <LocaleProvider>
      <WikiBanner wikiMeta={meta} onDelete={() => {}} />
      <WikiContextDrawer
        wikiMeta={meta}
        wikiId="w1"
        allWikiMetas={new Map()}
        onNavigateNote={() => {}}
        onUpdateWikiMeta={() => {}}
        onWriteRationale={() => {}}
      />
    </LocaleProvider>,
  );
  for (const button of view.container.querySelectorAll("button")) {
    if (button.querySelector(".lucide-chevron-down")) fireEvent.click(button);
  }
  cleanup();
}

describe("型の違うナレッジの欄", () => {
  it("正しい値は変えない", () => {
    expect(repaired(SAMPLE)).toStrictEqual(SAMPLE);
  });

  it("どの欄を差し替えても描ける", { timeout: 120_000 }, () => {
    const failures: string[] = [];
    // 直したあとの形が同じなら、描くのは 1 回でよい
    const drawn = new Set<string>();
    for (const { label, value } of mutations(SAMPLE)) {
      try {
        const meta = repaired(value);
        const shape = JSON.stringify(meta);
        if (drawn.has(shape)) continue;
        drawn.add(shape);
        renderAll(meta);
      } catch (e) {
        cleanup();
        failures.push(`${label}: ${(e as Error).message}`);
      }
    }
    expect(failures).toEqual([]);
  });
});
