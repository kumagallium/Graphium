// 来歴の agent: 同じ ID の別の agent に結びつけない（記号違いのモデル名・外で仕込まれた type 違い）

import { describe, expect, it } from "vitest";
import type { GraphiumDocument } from "../../lib/document-types";
import { recordRevision } from "./tracker";
import type { DocumentProvenance } from "./types";

const doc = (provenance?: DocumentProvenance, body = "a") =>
  ({
    version: 6,
    title: "t",
    pages: [{ id: "main", title: "t", blocks: [{ id: "p", type: "paragraph", props: {}, content: [{ type: "text", text: body, styles: {} }], children: [] }], labels: {}, provLinks: [], knowledgeLinks: [] }],
    source: "human",
    createdAt: "",
    modifiedAt: "",
    ...(provenance ? { documentProvenance: provenance } : {}),
  }) as unknown as GraphiumDocument;

describe("ensureAgent（recordRevision 経由）", () => {
  it("記号だけ違うモデル名は別の agent になる（ID が重ならない）", async () => {
    let d = await recordRevision(doc(), null, "ai_generation", { agentLabel: "gpt-4.1", force: true });
    d = await recordRevision(d, d.pages[0], "ai_generation", { agentLabel: "gpt_4.1", force: true });
    const agents = d.documentProvenance!.agents;
    expect(agents).toHaveLength(2);
    expect(new Set(agents.map((a) => a.id)).size).toBe(2);
    expect(agents.map((a) => a.label)).toEqual(["gpt-4.1", "gpt_4.1"]);
    const acts = d.documentProvenance!.activities;
    expect(acts[0].wasAssociatedWith).not.toBe(acts[1].wasAssociatedWith);
  });

  it("同じ ID で type が違う agent が既にあっても乗らない。email も書き込まない", async () => {
    const planted: DocumentProvenance = {
      revisions: [],
      activities: [],
      agents: [{ id: "agent_ai_AI", type: "human", label: "someone" } as never],
    };
    const d = await recordRevision(doc(planted), null, "ai_draft_adopt", { agentLabel: "AI", force: true, email: "me@example.com" });
    const agents = d.documentProvenance!.agents;
    expect(agents).toHaveLength(2);
    expect(agents[0]).toEqual({ id: "agent_ai_AI", type: "human", label: "someone" });
    expect(agents[1]).toMatchObject({ id: "agent_ai_AI_2", type: "ai", label: "AI" });
    expect(d.documentProvenance!.activities[0].wasAssociatedWith).toBe("agent_ai_AI_2");
  });

  it("同じ label・type なら同じ agent を使い続ける（既存の ID は変えない）", async () => {
    let d = await recordRevision(doc(), null, "ai_generation", { agentLabel: "model-x", force: true });
    d = await recordRevision(d, d.pages[0], "ai_generation", { agentLabel: "model-x", force: true });
    expect(d.documentProvenance!.agents).toHaveLength(1);
    expect(d.documentProvenance!.agents[0].id).toBe("agent_ai_model_x");
    d = await recordRevision(d, d.pages[0], "human_edit", { force: true });
    d = await recordRevision(d, d.pages[0], "human_edit", { force: true });
    expect(d.documentProvenance!.agents.filter((a) => a.type === "human")).toHaveLength(1);
    expect(d.documentProvenance!.agents.find((a) => a.type === "human")!.id).toBe("agent_human");
  });

  it("人の agent の ID（agent_human）を ai の agent が先に持っていても、人の記録はそれに乗らない", async () => {
    const planted: DocumentProvenance = { revisions: [], activities: [], agents: [{ id: "agent_human", type: "ai", label: "x" } as never] };
    const d = await recordRevision(doc(planted), null, "human_edit", { force: true });
    expect(d.documentProvenance!.agents[1]).toMatchObject({ id: "agent_human_2", type: "human" });
  });
});
