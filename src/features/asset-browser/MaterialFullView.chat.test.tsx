// @vitest-environment jsdom
// 素材の全画面の「AI に聞く」が、前のやり取りを踏まえて答えられることのテスト。
//
// 対象の不変条件:
// - 2 通目からは、それまでの質問と回答も一緒に送る（「それは？」が通じる）
// - 送り直し（rewindIndex）では、その位置から先のやり取りを送らない
// - 使えない口（画像の添付・参照する範囲）は出さない

import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";

const mocks = vi.hoisted(() => ({
  runAgent: vi.fn(async (_req: unknown, _signal?: AbortSignal) => ({ message: "1050 ℃ です", session_id: "s1" })),
  panelProps: null as Record<string, unknown> | null,
}));

vi.mock("../ai-assistant/panel", async (original) => ({
  ...(await original<typeof import("../ai-assistant/panel")>()),
  AiAssistantPanel: (props: Record<string, unknown>) => {
    mocks.panelProps = props;
    return <div data-testid="chat-panel" />;
  },
}));
vi.mock("../ai-assistant/api", async (original) => ({
  ...(await original<typeof import("../ai-assistant/api")>()),
  runAgent: mocks.runAgent,
}));
vi.mock("../ai-assistant/use-app-data-chat-persistence", () => ({ useAppDataChatPersistence: () => {} }));
vi.mock("../ai-assistant/cited-document-context", async (original) => ({
  ...(await original<typeof import("../ai-assistant/cited-document-context")>()),
  assembleCitedAssetContext: async () => "素材の本文",
}));
vi.mock("../source-trust/ai-gate", async (original) => ({
  ...(await original<typeof import("../source-trust/ai-gate")>()),
  ensureAiGate: async () => {}, isExcludedFromAi: () => false,
}));
vi.mock("../settings", async (original) => ({
  ...(await original<typeof import("../settings")>()),
  isAgentConfigured: () => true, getChatSynthesisModelName: () => undefined,
}));
vi.mock("../../lib/storage/registry", () => ({ getActiveProvider: () => ({ id: "test" }) }));
vi.mock("./media-preview", () => ({ MediaPreview: () => null }));
vi.mock("./asset-graph-panel", () => ({ AssetGraphPanel: () => null, shouldShowAssetGraph: () => false }));
vi.mock("./material-detail-header", () => ({ MaterialDetailHeader: () => null }));
vi.mock("./material-metadata-section", () => ({ MaterialMetadataSection: () => null }));
vi.mock("./FindInMaterial", () => ({ FindInMaterial: () => null, isFindableMaterial: () => false }));

import { LocaleProvider } from "../../i18n";
import { AiAssistantProvider } from "../ai-assistant/store";
import { MaterialFullView } from "./MaterialFullView";
import type { MediaIndexEntry } from "./media-index";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const PDF: MediaIndexEntry = {
  fileId: "pdf-1", name: "paper.pdf", type: "pdf", mimeType: "application/pdf",
  url: "https://example.test/paper.pdf", thumbnailUrl: "", uploadedAt: "2026-01-03T00:00:00.000Z", usedIn: [],
};

type Submit = (q: string, attached?: unknown, scope?: unknown, rewindIndex?: number) => unknown;
const submit = (q: string, rewindIndex?: number) =>
  act(async () => {
    await (mocks.panelProps!.onSubmit as Submit)(q, undefined, undefined, rewindIndex);
  });
const sent = (call: number) =>
  (mocks.runAgent.mock.calls[call][0] as { messages?: { role: string; content: string }[] }).messages;

function open() {
  render(
    <LocaleProvider>
      <AiAssistantProvider>
        <MaterialFullView
          entry={PDF}
          mediaIndex={{ version: 7, updatedAt: "2026-01-04T00:00:00.000Z", media: [PDF] }}
          initialRightTab="chat"
          onClose={() => {}}
        />
      </AiAssistantProvider>
    </LocaleProvider>,
  );
  expect(screen.getByTestId("chat-panel")).toBeTruthy();
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("素材の「AI に聞く」", () => {
  it("2 通目は、1 通目の質問と回答も一緒に送る", async () => {
    open();
    await submit("焼く温度は？");
    await submit("それは何時間？");
    const messages = sent(1)!;
    expect(messages.map((m) => m.role)).toEqual(["user", "assistant", "user"]);
    expect(messages[0].content).toBe("焼く温度は？");
    expect(messages[1].content).toBe("1050 ℃ です");
    // 素材の本文は、いまの質問にだけ付ける（前の質問には積まない）
    expect(messages[2].content).toContain("それは何時間？");
    expect(messages[2].content).toContain("素材の本文");
  });

  it("前の質問を直して送り直すと、その先のやり取りは送らない", async () => {
    open();
    await submit("焼く温度は？");
    await submit("焼く時間は？", 0);
    expect(sent(1)!.map((m) => m.role)).toEqual(["user"]);
  });

  it("画像の添付と、参照する範囲の切り替えは出さない（送っても使われない）", () => {
    open();
    expect(mocks.panelProps).toMatchObject({ acceptsImages: false, showScope: false });
  });
});
