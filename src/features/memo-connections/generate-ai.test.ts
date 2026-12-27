// AI の組（B）の自動の送り方: ワクワクの付いたメモだけ・まだ見てもらっていない分だけ・失敗したらしばらく送らない
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CaptureEntry, CaptureIndex } from "../mobile-capture";

const store = new Map<string, unknown>();
const provider = {
  readAppData: async (k: string) => (store.has(k) ? structuredClone(store.get(k)) : null),
  writeAppData: async (k: string, v: unknown) => {
    store.set(k, structuredClone(v));
  },
  listAppDataKeys: async () => [...store.keys()],
};
vi.mock("../../lib/storage/registry", () => ({ getActiveProvider: () => provider }));
vi.mock("../../lib/platform", () => ({ apiBase: () => "/api" }));
vi.mock("../meeting-recorder/cleanup-service", () => ({ cleanupHeaders: () => ({ "Content-Type": "application/json" }) }));
const settings = { ai: true, agent: true, meetingAi: true };
vi.mock("../settings/store", () => ({
  getMeetingAiModelName: () => "m",
  isAgentConfigured: () => settings.agent,
  isMemoConnectionsAiEnabled: () => settings.ai,
  isMeetingAiEnabled: () => settings.meetingAi,
}));
const embedTexts = vi.fn(async (texts: string[]) => ({ ok: true, vectors: texts.map((_, i) => [1, i]), modelVersion: "e" }));
vi.mock("../embedding/client", () => ({ embedTexts: (texts: string[]) => embedTexts(texts) }));

import { __resetEnsureMemoConnectionCandidatesForTest, ensureMemoConnectionAiPicks, ensureMemoConnectionCandidates } from "./generate";
import { __resetMemoConnectionCandidatesForTest, loadMemoConnectionCandidateFile } from "./candidates";

const long = (s: string) => `${s} それなりに長い本文がここに続きます。`;
function memo(id: string, over: Partial<CaptureEntry> = {}): CaptureEntry {
  return { id, text: long(id), createdAt: `2026-01-0${id.slice(1)}T00:00:00.000Z`, ...over };
}
function index(captures: CaptureEntry[]): CaptureIndex {
  return { version: 1, updatedAt: "2026-01-01T00:00:00.000Z", captures };
}

type Sent = { items: { id: string; candidates: { id: string }[] }[] };
let sent: Sent[] = [];
let failNext = false;

beforeEach(() => {
  store.clear();
  sent = [];
  failNext = false;
  Object.assign(settings, { ai: true, agent: true, meetingAi: true });
  embedTexts.mockClear();
  __resetEnsureMemoConnectionCandidatesForTest();
  __resetMemoConnectionCandidatesForTest();
  vi.stubGlobal("fetch", async (_url: string, init: { body: string }) => {
    if (failNext) return new Response("x", { status: 500 });
    const body = JSON.parse(init.body) as Sent;
    sent.push(body);
    const picks = body.items.map((it) => ({ own: it.id, candidate: it.candidates[0].id, reason: "形が同じ" }));
    return new Response(JSON.stringify({ picks, model: "m" }), { status: 200 });
  });
});
afterEach(() => vi.unstubAllGlobals());

const idx = index([memo("m1"), memo("m2"), memo("m3"), memo("m4")]);
const lang = { language: "ja" as const };

describe("ensureMemoConnectionAiPicks", () => {
  it("ワクワクの付いたメモだけを送り、ai 節に組と見てもらった印を残す", async () => {
    const n = await ensureMemoConnectionAiPicks(idx, new Set(["m2"]), lang);
    expect(n).toBe(1);
    expect(sent.flatMap((s) => s.items.map((i) => i.id))).toEqual(["m2"]);
    const file = await loadMemoConnectionCandidateFile();
    expect(file?.ai?.pairs.map((p) => p.own)).toEqual(["m2"]);
    expect(Object.keys(file?.ai?.checked ?? {})).toEqual(["m2"]);
  });

  it("見てもらったメモは送り直さず、新しくワクワクを付けたメモの分だけ送る", async () => {
    await ensureMemoConnectionAiPicks(idx, new Set(["m2"]), lang);
    sent = [];
    expect(await ensureMemoConnectionAiPicks(idx, new Set(["m2"]), lang)).toBe(0);
    expect(sent).toHaveLength(0);
    await ensureMemoConnectionAiPicks(idx, new Set(["m2", "m3"]), lang);
    expect(sent.flatMap((s) => s.items.map((i) => i.id))).toEqual(["m3"]);
    const file = await loadMemoConnectionCandidateFile();
    expect(file?.ai?.pairs.map((p) => p.own).sort()).toEqual(["m2", "m3"]);
  });

  it("編集されたメモは見直す", async () => {
    await ensureMemoConnectionAiPicks(idx, new Set(["m2"]), lang);
    sent = [];
    const edited = index([memo("m1"), memo("m2", { modifiedAt: "2026-02-01T00:00:00.000Z" }), memo("m3"), memo("m4")]);
    await ensureMemoConnectionAiPicks(edited, new Set(["m2"]), lang);
    expect(sent.flatMap((s) => s.items.map((i) => i.id))).toEqual(["m2"]);
  });

  it("設定がオフ・音声ノートの AI がオフ・モデルが無いなら送らない", async () => {
    for (const off of [{ ai: false }, { agent: false }, { meetingAi: false }]) {
      Object.assign(settings, { ai: true, agent: true, meetingAi: true }, off);
      expect(await ensureMemoConnectionAiPicks(idx, new Set(["m2"]), lang)).toBe(0);
    }
    expect(sent).toHaveLength(0);
  });

  it("失敗したら、しばらく送らない", async () => {
    failNext = true;
    expect(await ensureMemoConnectionAiPicks(idx, new Set(["m2"]), lang)).toBe(0);
    failNext = false;
    expect(await ensureMemoConnectionAiPicks(idx, new Set(["m2"]), lang)).toBe(0);
    expect(sent).toHaveLength(0);
  });

  it("埋め込みの組の作り直しは ai 節を消さず、同じメモを 2 度埋め込まない", async () => {
    await ensureMemoConnectionCandidates(idx);
    await ensureMemoConnectionAiPicks(idx, new Set(["m2"]), lang);
    expect(embedTexts).toHaveBeenCalledTimes(1);
    const file = await loadMemoConnectionCandidateFile();
    expect(file?.pairs.length).toBeGreaterThan(0);
    expect(file?.pairs.every((p) => p.origin === "near" || p.origin === "spread")).toBe(true);
    expect(file?.ai?.pairs).toHaveLength(1);
  });
});
