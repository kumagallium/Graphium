import { describe, expect, it } from "vitest";
import { inferModelAcceptsImages, modelAcceptsImages, visionToStore } from "./model-vision";

describe("modelAcceptsImages", () => {
  it("Anthropic・Google・Copilot は読める", () => {
    expect(modelAcceptsImages({ provider: "anthropic", modelId: "claude-sonnet-5-5" })).toBe(true);
    expect(modelAcceptsImages({ provider: "google", modelId: "gemini-3-pro" })).toBe(true);
    expect(modelAcceptsImages({ provider: "copilot-subscription", modelId: "gpt-5" })).toBe(true);
  });

  it("OpenAI 公式は古い文字だけの系列を外す", () => {
    expect(modelAcceptsImages({ provider: "openai", modelId: "gpt-5" })).toBe(true);
    expect(modelAcceptsImages({ provider: "openai", modelId: "gpt-3.5-turbo" })).toBe(false);
    expect(modelAcceptsImages({ provider: "openai", modelId: "o3-mini" })).toBe(false);
    expect(modelAcceptsImages({ provider: "openai", modelId: "gpt-4" })).toBe(false);
    expect(modelAcceptsImages({ provider: "openai", modelId: "gpt-4-0613" })).toBe(false);
    expect(modelAcceptsImages({ provider: "openai", modelId: "gpt-4-turbo" })).toBe(true);
    expect(modelAcceptsImages({ provider: "openai", modelId: "gpt-4o-mini" })).toBe(true);
  });

  it("互換サーバーは名前に画像対応の系列があるときだけ", () => {
    expect(modelAcceptsImages({ provider: "openai-compatible", modelId: "gpt-oss-120b", apiBase: "https://x" })).toBe(false);
    expect(modelAcceptsImages({ provider: "openai-compatible", modelId: "llama-3.1-8b" })).toBe(false);
    expect(modelAcceptsImages({ provider: "openai-compatible", modelId: "qwen2.5-vl-7b-instruct" })).toBe(true);
    expect(modelAcceptsImages({ provider: "openai-compatible", modelId: "google/gemma-3-12b" })).toBe(true);
    // apiBase 付きの openai も互換サーバー扱い
    expect(modelAcceptsImages({ provider: "openai", modelId: "gpt-oss-120b", apiBase: "https://x" })).toBe(false);
    expect(modelAcceptsImages({ provider: "openai", modelId: "llava-1.6", apiBase: "http://localhost:1234/v1" })).toBe(true);
  });

  it("不明・未指定は読めない扱い", () => {
    expect(modelAcceptsImages(undefined)).toBe(false);
    expect(modelAcceptsImages({ provider: "something", modelId: "x" })).toBe(false);
  });

  it("Gemma 4 系列は画像を読める（OpenAI 互換でつないだときも）", () => {
    expect(modelAcceptsImages({ provider: "openai-compatible", modelId: "preview/gemma-4-31B-it" })).toBe(true);
    expect(modelAcceptsImages({ provider: "openai", modelId: "gemma4-27b", apiBase: "http://localhost:1234/v1" })).toBe(true);
  });

  it("名前に印が無くても、画像を読めると確かめたモデルは読める。同系列の別モデルへは広げない", () => {
    for (const modelId of ["preview/Kimi-K2.7-Code", "preview/Qwen3.6-35B-A3B", "qwen3.6:35b", "preview/GLM-5.3-Flash", "preview/DeepSeek-V4.1-Flash-1017"]) {
      expect(modelAcceptsImages({ provider: "openai-compatible", modelId })).toBe(true);
    }
    for (const modelId of ["kimi-k2-instruct", "qwen3-0.6b", "glm-4.5", "deepseek-v3", "Weblab-MedLLM-gpt-oss-120b"]) {
      expect(modelAcceptsImages({ provider: "openai-compatible", modelId })).toBe(false);
    }
  });

  it("利用者が決めた値が名前の判定より優先される", () => {
    expect(modelAcceptsImages({ provider: "openai-compatible", modelId: "my-private-model", vision: true })).toBe(true);
    expect(modelAcceptsImages({ provider: "anthropic", modelId: "claude-sonnet-5-5", vision: false })).toBe(false);
    // 未設定（undefined / null）は名前で推し量る
    expect(modelAcceptsImages({ provider: "openai-compatible", modelId: "gpt-oss-120b", vision: null })).toBe(false);
    // 推し量りは決めた値を見ない
    expect(inferModelAcceptsImages({ provider: "openai-compatible", modelId: "my-private-model", vision: true })).toBe(false);
  });
});

describe("visionToStore", () => {
  it("推し量った値と同じなら保存しない（undefined）、違えば保存する", () => {
    const compat = { provider: "openai-compatible", modelId: "gpt-oss-120b" };
    expect(visionToStore(compat, false)).toBeUndefined();
    expect(visionToStore(compat, true)).toBe(true);
    const claude = { provider: "anthropic", modelId: "claude-sonnet-5-5" };
    expect(visionToStore(claude, true)).toBeUndefined();
    expect(visionToStore(claude, false)).toBe(false);
  });
});
