import { describe, it, expect } from "vitest";
import { classifyChatFailure } from "./chat-failure";

const m = (message: string, code?: string) => classifyChatFailure({ message, code });

describe("classifyChatFailure（コード）", () => {
  it("コードの対応", () => {
    expect(m("x", "NO_MODEL_REGISTERED")).toBe("notConfigured");
    expect(m("x", "CHATGPT_PLAN_LIMIT_REACHED")).toBe("limit");
    expect(m("x", "INVALID_API_KEY")).toBe("auth");
    expect(m("x", "API_KEY_REENTRY_REQUIRED")).toBe("auth");
    expect(m("x", "LOCAL_MODEL_UNAVAILABLE")).toBe("unreachable");
    expect(m("x", "AI_CALL_TIMEOUT")).toBe("unreachable");
  });
  it("それ以外のコードは unknown（文字列は見ない）", () => {
    expect(m("429 quota", "ATOMIZER_OUTPUT_UNPARSEABLE")).toBe("unknown");
  });
  it("コードが文字列より先", () => {
    expect(m("Cannot connect", "INVALID_API_KEY")).toBe("auth");
  });
});

describe("classifyChatFailure（文字列）", () => {
  it("limit", () => {
    expect(m("HTTP 429 Too Many Requests")).toBe("limit");
    expect(m("You exceeded your current quota")).toBe("limit");
    expect(m("Usage limit reached")).toBe("limit");
  });
  it("auth", () => {
    expect(m("401 Unauthorized")).toBe("auth");
    expect(m("Invalid API key provided")).toBe("auth");
    expect(m("Authentication failed")).toBe("auth");
  });
  it("notConfigured", () => {
    expect(m("No model selected")).toBe("notConfigured");
    expect(m("provider not configured")).toBe("notConfigured");
    expect(m("AI モデルが登録されていません")).toBe("notConfigured");
  });
  it("unreachable", () => {
    expect(m("Failed after 3 attempts. Last error: Cannot connect to API: bad port")).toBe("unreachable");
    expect(m("connect ECONNREFUSED 127.0.0.1:11434")).toBe("unreachable");
    expect(m("request timed out")).toBe("unreachable");
  });
  it("unknown", () => {
    expect(m("something odd")).toBe("unknown");
    expect(m("")).toBe("unknown");
  });
  it("判定の順: limit が auth・unreachable より先", () => {
    expect(m("429 network error")).toBe("limit");
    expect(m("403 timeout")).toBe("auth");
  });

  it("数字は独立した状態コードのときだけ見る・接続できないときのブラウザの文を拾う", () => {
    const m = (message: string) => classifyChatFailure({ message });
    // 文中の数字の並びを状態コードと取り違えない
    expect(m("prompt resulted in 140123 tokens")).toBe("unknown");
    expect(m("max_tokens 4290 exceeded")).toBe("unknown");
    expect(m("status=429")).toBe("limit");
    expect(m("HTTP 403: insufficient permissions")).toBe("auth");
    // デスクトップ版（WKWebView）と Chrome で、API に届かなかったときの文
    expect(m("Load failed")).toBe("unreachable");
    expect(m("TypeError: Failed to fetch")).toBe("unreachable");
  });
});
