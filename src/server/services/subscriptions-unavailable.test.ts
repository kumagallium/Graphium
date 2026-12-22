// サブスク型の接続先を扱えない土台（Node.js が無い場所）で、中核がどう振る舞うかのテスト。
// 「この端末では使えない」という理由で、その接続先だけが失敗する。API キーの接続先は影響を受けない。

import { afterEach, describe, expect, it, vi } from "vitest";
import { createMemoryHost } from "../host/memory.js";

afterEach(() => {
  vi.doUnmock("../host/index.js");
  vi.resetModules();
});

async function loadWithMemoryHost<T>(path: string): Promise<T> {
  vi.resetModules();
  const host = createMemoryHost();
  vi.doMock("../host/index.js", () => ({ host }));
  return (await import(path)) as T;
}

const base = { id: "m", name: "m", apiKey: "", apiBase: null as string | null };

describe("サブスク型を扱えない土台", () => {
  it("Copilot のモデルは、使えない理由で作れない。一覧も同じ", async () => {
    const llm = await loadWithMemoryHost<typeof import("./llm.js")>("./llm.js");
    await expect(
      llm.createModel({ ...base, provider: "copilot-subscription", modelId: "default" } as never),
    ).rejects.toThrow(/GitHub Copilot is not available on this device/);
    await expect(llm.fetchAvailableModels("copilot-subscription", "")).rejects.toThrow(
      /GitHub Copilot is not available on this device/,
    );
  });

  it("ChatGPT プランは、モデルの一覧を取るところでトークンをもらえずに失敗する", async () => {
    const llm = await loadWithMemoryHost<typeof import("./llm.js")>("./llm.js");
    await expect(llm.fetchAvailableModels("chatgpt-plan", "")).rejects.toThrow(
      /Sign in with ChatGPT is not available on this device/,
    );
  });

  it("API キーの接続先は、そのまま作れる", async () => {
    const llm = await loadWithMemoryHost<typeof import("./llm.js")>("./llm.js");
    const model = await llm.createModel({ ...base, provider: "openai", modelId: "gpt-x", apiKey: "k" } as never);
    expect(model).toBeDefined();
  });
});
