// 利用者のスキル（body.skills）が、生成系ルートのシステムプロンプトの末尾に足されること。
// skills が無いときは、プロンプトが変更前（ビルダーの出力そのまま）と同一であること。
import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("../services/llm.js", () => ({ createModel: vi.fn(async () => ({})) }));
vi.mock("../services/header-model.js", () => ({
  resolveModelConfig: vi.fn(() => ({ provider: "anthropic", modelId: "m1", vision: true })),
}));
vi.mock("../services/agent-loop.js", () => ({
  // 計画の JSON として読める出力を返す。手順抽出としては blocks が空になり、再試行も走る
  runAgentLoop: vi.fn(async () => ({
    message: JSON.stringify({ title: "t", procedure: "p", runs: [{ name: "r" }] }),
    model: "m1",
    tokenUsage: { inputTokens: 1, outputTokens: 2 },
  })),
}));

import { runAgentLoop } from "../services/agent-loop.js";
import { buildAppliedSkillSection } from "../../features/skill/skill-purpose.js";
import { buildProvIngesterSystemPrompt } from "../services/prov-ingester.js";
import { buildExperimentPlannerSystemPrompt } from "../services/experiment-planner.js";
import {
  buildSourceTopicReviserSystemPrompt,
  buildTopicMergerSystemPrompt,
  buildSourceSummarySystemPrompt,
  buildAnswerRewriterSystemPrompt,
} from "../services/wiki-topic-writer.js";
import { buildMeetingMergeSystemPrompt } from "../services/meeting-summary.js";
import { buildPaperNotesSystemPrompt, buildPaperPageSystemPrompt } from "../services/paper-notes.js";
import { buildKnowledgeSchemaPromptSection } from "../../features/skill/skill-service.js";
import prov from "./prov.js";
import wiki from "./wiki.js";
import meeting from "./meeting.js";
import paperNotes from "./paper-notes.js";

const SKILLS = [{ title: "Field A", prompt: "Use the term X." }];
const SECTION = (purpose: Parameters<typeof buildAppliedSkillSection>[1]) =>
  buildAppliedSkillSection(SKILLS, purpose);

function call(app: { request: (p: string, i: RequestInit) => Response | Promise<Response> }, path: string, body: unknown) {
  return app.request(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

/** 最初のモデル呼び出しのシステムプロンプト */
const firstPrompt = (n = 0) => vi.mocked(runAgentLoop).mock.calls[n][0].systemPrompt as string;

beforeEach(() => {
  vi.mocked(runAgentLoop).mockClear();
});

describe("prov: procedure", () => {
  const pdf = { text: "x".repeat(80), title: "T", language: "en" };

  it("/ingest-pdf: skills なしは従来と同一、ありは末尾に節", async () => {
    await call(prov, "/ingest-pdf", pdf);
    const base = buildProvIngesterSystemPrompt("en", undefined);
    expect(firstPrompt()).toBe(base);
    vi.mocked(runAgentLoop).mockClear();
    await call(prov, "/ingest-pdf", { ...pdf, skills: SKILLS });
    expect(firstPrompt()).toBe(base + SECTION("procedure"));
    expect(firstPrompt()).toContain("## User skills");
  });

  it("/ingest-pdf: 再試行でも同じ systemPrompt を使う", async () => {
    await call(prov, "/ingest-pdf", { ...pdf, skills: SKILLS });
    const calls = vi.mocked(runAgentLoop).mock.calls;
    expect(calls.length).toBe(2); // blocks が空なので 1 回だけ引き直す
    expect(calls[1][0].systemPrompt).toBe(calls[0][0].systemPrompt);
  });

  it("/plan-from-answer: 手順抽出の側だけに足し、計画の生成には足さない", async () => {
    const body = { question: "q", answer: "a".repeat(40), language: "en" };
    await call(prov, "/plan-from-answer", { ...body, skills: SKILLS });
    const calls = vi.mocked(runAgentLoop).mock.calls.map((c) => c[0].systemPrompt as string);
    expect(calls[0]).toBe(buildExperimentPlannerSystemPrompt("en"));
    expect(calls[1]).toBe(buildProvIngesterSystemPrompt("en", undefined) + SECTION("procedure"));
    vi.mocked(runAgentLoop).mockClear();
    await call(prov, "/plan-from-answer", body);
    expect(firstPrompt(1)).toBe(buildProvIngesterSystemPrompt("en", undefined));
  });
});

describe("wiki: knowledge", () => {
  const schema = "Schema text";
  const source = { id: "s1", title: "S", text: "text" };

  it("/revise-topic: Knowledge Schema の後ろにスキルの節", async () => {
    const body = { title: "T", language: "en", currentBody: "", source, knowledgeSchema: schema };
    await call(wiki, "/revise-topic", body);
    const base = buildSourceTopicReviserSystemPrompt("en", undefined) + buildKnowledgeSchemaPromptSection(schema);
    expect(firstPrompt()).toBe(base);
    vi.mocked(runAgentLoop).mockClear();
    await call(wiki, "/revise-topic", { ...body, skills: SKILLS });
    expect(firstPrompt()).toBe(base + SECTION("knowledge"));
  });

  it("/summarize-source", async () => {
    const body = { source, language: "en", knowledgeSchema: schema };
    await call(wiki, "/summarize-source", body);
    const base = buildSourceSummarySystemPrompt("en", schema);
    expect(firstPrompt()).toBe(base);
    vi.mocked(runAgentLoop).mockClear();
    await call(wiki, "/summarize-source", { ...body, skills: SKILLS });
    expect(firstPrompt()).toBe(base + SECTION("knowledge"));
  });

  it("/merge-topics", async () => {
    const body = { title: "T", language: "en", bodies: ["a", "b"], knowledgeSchema: schema };
    await call(wiki, "/merge-topics", body);
    const base = buildTopicMergerSystemPrompt("en") + buildKnowledgeSchemaPromptSection(schema);
    expect(firstPrompt()).toBe(base);
    vi.mocked(runAgentLoop).mockClear();
    await call(wiki, "/merge-topics", { ...body, skills: SKILLS });
    expect(firstPrompt()).toBe(base + SECTION("knowledge"));
  });

  it("/rewrite-answer", async () => {
    const body = { question: "q", answer: "a", language: "en" };
    await call(wiki, "/rewrite-answer", body);
    const base = buildAnswerRewriterSystemPrompt("en");
    expect(firstPrompt()).toBe(base);
    vi.mocked(runAgentLoop).mockClear();
    await call(wiki, "/rewrite-answer", { ...body, skills: SKILLS });
    expect(firstPrompt()).toBe(base + SECTION("knowledge"));
  });

  it("足さないルート（/route-topics）は skills があっても変わらない", async () => {
    const body = { language: "en", source, existingTopics: [], knowledgeSchema: schema };
    await call(wiki, "/route-topics", body);
    const without = firstPrompt();
    vi.mocked(runAgentLoop).mockClear();
    await call(wiki, "/route-topics", { ...body, skills: SKILLS });
    expect(firstPrompt()).toBe(without);
    expect(without).not.toContain("## User skills");
  });
});

describe("meeting: summary", () => {
  const utterances = [{ id: "u1", track: "mic", startMs: 0, text: "決めた" }];

  it("/summarize", async () => {
    await call(meeting, "/summarize", { language: "ja", utterances });
    const without = firstPrompt();
    expect(without).not.toContain("## User skills");
    vi.mocked(runAgentLoop).mockClear();
    await call(meeting, "/summarize", { language: "ja", utterances, skills: SKILLS });
    expect(firstPrompt()).toBe(without + SECTION("summary"));
  });

  it("「伏せる」がオンの要約にはスキルを足さない（/summarize・/summarize-merge）", async () => {
    await call(meeting, "/summarize", { language: "ja", utterances, mask: true });
    const without = firstPrompt();
    vi.mocked(runAgentLoop).mockClear();
    await call(meeting, "/summarize", { language: "ja", utterances, mask: true, skills: SKILLS });
    expect(firstPrompt()).toBe(without);
    vi.mocked(runAgentLoop).mockClear();
    const summary = { decisions: [{ text: "A", sources: ["u1"] }], todos: [], issues: [] };
    await call(meeting, "/summarize-merge", { language: "en", summary, mask: true, skills: SKILLS });
    expect(firstPrompt()).toBe(buildMeetingMergeSystemPrompt("en", true));
  });

  it("/summarize-merge", async () => {
    const summary = { decisions: [{ text: "A", sources: ["u1"] }], todos: [], issues: [] };
    await call(meeting, "/summarize-merge", { language: "en", summary });
    expect(firstPrompt()).toBe(buildMeetingMergeSystemPrompt("en", false));
    vi.mocked(runAgentLoop).mockClear();
    await call(meeting, "/summarize-merge", { language: "en", summary, skills: SKILLS });
    expect(firstPrompt()).toBe(buildMeetingMergeSystemPrompt("en", false) + SECTION("summary"));
  });

  it("/cleanup（判定側）には足さない", async () => {
    await call(meeting, "/cleanup", { language: "ja", utterances, skills: SKILLS });
    for (const c of vi.mocked(runAgentLoop).mock.calls) {
      expect(c[0].systemPrompt).not.toContain("## User skills");
    }
  });
});

describe("paper-notes: handwriting", () => {
  const image = { mediaType: "image/png", data: "AAAA" };

  it("/transcribe", async () => {
    await call(paperNotes, "/transcribe", { language: "en", image });
    expect(firstPrompt()).toBe(buildPaperPageSystemPrompt("en"));
    vi.mocked(runAgentLoop).mockClear();
    await call(paperNotes, "/transcribe", { language: "en", image, skills: SKILLS });
    expect(firstPrompt()).toBe(buildPaperPageSystemPrompt("en") + SECTION("handwriting"));
  });

  it("/read", async () => {
    const body = { language: "en", steps: [], image };
    await call(paperNotes, "/read", body);
    const without = firstPrompt();
    expect(without).toBe(buildPaperNotesSystemPrompt("en", [], null, null, undefined));
    vi.mocked(runAgentLoop).mockClear();
    await call(paperNotes, "/read", { ...body, skills: SKILLS });
    expect(firstPrompt()).toBe(without + SECTION("handwriting"));
  });
});
