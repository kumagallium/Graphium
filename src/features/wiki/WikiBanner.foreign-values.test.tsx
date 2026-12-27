// @vitest-environment jsdom
// ファイルを直接書いた値（定義に無い verdict・型の違う版の履歴）でも描画が落ちない

import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";

vi.mock("react-pdf", () => ({ Document: () => null, Page: () => null, pdfjs: { GlobalWorkerOptions: {} } }));
vi.mock("react-pdf/dist/Page/TextLayer.css", () => ({}));
vi.mock("../../lib/pdfjs-config", () => ({}));
vi.mock("../../base/editor", () => ({ SandboxEditor: () => <div /> }));

import { LocaleProvider } from "../../i18n";
import { repairDocumentShape } from "../../lib/document-shape";
import { DocumentProvenancePanel } from "../document-provenance/DocumentProvenancePanel";
import { WikiBanner } from "./WikiBanner";

afterEach(cleanup);

const wiki = (extra: Record<string, unknown>) =>
  repairDocumentShape({
    version: 6,
    title: "t",
    pages: [],
    source: "ai",
    wikiMeta: { kind: "claim", derivedFromNotes: [], derivedFromChats: [], ...extra },
  }).wikiMeta as any;

const BAD = ["x", "constructor", "__proto__", "toString", 5];

describe("定義に無い値の WikiBanner", () => {
  it.each(BAD)("%j", (v) => {
    for (const meta of [
      { epistemicStatus: v },
      { modalQualifier: v },
      { grounding: { validity: { verdict: v } } },
      { sourceCheck: { verdict: v, entries: [] } },
      { sourceCheck: v },
      { sourceCheck: {} },
    ]) {
      expect(() =>
        render(
          <LocaleProvider>
            <WikiBanner wikiMeta={wiki(meta)} onDelete={() => {}} />
          </LocaleProvider>,
        ),
      ).not.toThrow();
      cleanup();
    }
  });
});

describe("型の違う版の履歴", () => {
  it.each([5, null, { a: 1 }, { labelsChanged: "x" }])("summary が %j", (summary) => {
    const doc = repairDocumentShape({
      pages: [],
      documentProvenance: {
        revisions: [{ id: "r1", savedAt: "2026-01-01T00:00:00Z", summary, wasGeneratedBy: "a1" }],
        activities: [],
        agents: [],
      },
    }) as any;
    expect(() =>
      render(
        <LocaleProvider>
          <DocumentProvenancePanel provenance={doc.documentProvenance} />
        </LocaleProvider>,
      ),
    ).not.toThrow();
  });
});
