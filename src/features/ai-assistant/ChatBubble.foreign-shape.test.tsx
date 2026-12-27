// @vitest-environment jsdom
// ノートに保存されたチャットの欄の型が違っても、吹き出しが落ちない

import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";

vi.mock("react-pdf", () => ({ Document: () => null, Page: () => null, pdfjs: { GlobalWorkerOptions: {} } }));
vi.mock("react-pdf/dist/Page/TextLayer.css", () => ({}));
vi.mock("../../lib/pdfjs-config", () => ({}));
vi.mock("../../base/editor", () => ({ SandboxEditor: () => <div /> }));

import { LocaleProvider } from "../../i18n";
import { repairDocumentShape } from "../../lib/document-shape";
import { mutations } from "../../test-support/bad-values";
import { ChatBubble } from "./panel";

const COMMON = { timestamp: "2026-01-01T00:00:00Z" };
const SAMPLE = [
  {
    ...COMMON,
    role: "user",
    content: "質問",
    attachments: [{ id: "n1", title: "ノート", isWiki: true }],
    images: [{ ref: "media-text:chatimg_1", mimeType: "image/png", name: "a.png" }],
    pythonAsk: { blockId: "b1", context: "条件" },
  },
  {
    ...COMMON,
    role: "assistant",
    content: "回答",
    toolSteps: [{ tool: "search_my_knowledge", input: "q", hits: 1 }],
    searchFolder: null,
    readRefs: ["note:n1"],
    walkedEdges: [{ from: "a", to: "b" }],
    editProposals: [
      {
        id: "p1",
        target: { kind: "note", id: "n1", title: "t" },
        reason: "r",
        changes: [{ id: "c1", op: "replace", blockId: "b1", before: "前", after: "後" }],
      },
    ],
  },
];

const repaired = (messages: unknown) =>
  (
    repairDocumentShape({
      version: 6,
      title: "t",
      pages: [],
      chats: [{ id: "c", scopeBlockId: "b", scopeType: "page", messages: structuredClone(messages) }],
    }) as any
  ).chats[0].messages as any[];

afterEach(cleanup);

describe("型の違うチャットの欄", () => {
  it("正しい値は変えない", () => {
    expect(repaired(SAMPLE)).toStrictEqual(SAMPLE);
  });

  it("どの欄を差し替えても描ける", { timeout: 120_000 }, () => {
    const failures: string[] = [];
    for (const { label, value } of mutations(SAMPLE)) {
      try {
        render(
          <LocaleProvider>
            {repaired(value).map((message, i) => (
              <ChatBubble key={i} message={message} busy={false} onEditResend={() => {}} />
            ))}
          </LocaleProvider>,
        );
      } catch (e) {
        failures.push(`${label}: ${(e as Error).message}`);
      }
      cleanup();
    }
    expect(failures).toEqual([]);
  });
});
