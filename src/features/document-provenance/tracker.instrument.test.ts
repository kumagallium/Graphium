// 装置の結果の取り込み（instrument_run_adopt）の来歴: 書き手は装置・used・人の操作には数えないが守る・W3C では SoftwareAgent

import { describe, expect, it } from "vitest";
import type { GraphiumDocument } from "../../lib/document-types";
import { activityTypeLabelKey } from "./activity-label";
import { buildDocumentProvenanceBundle } from "./prov-output";
import { convertDocumentProvenance } from "../prov-export/export-jsonld";
import { agentTypeForActivity, hasHumanEditHistory, isHumanActivityType, recordRevision } from "./tracker";

const page = (text: string) => ({
  id: "main",
  title: "t",
  blocks: [{ id: "b1", type: "paragraph", content: [{ type: "text", text, styles: {} }], children: [] }],
  labels: {},
  provLinks: [],
  knowledgeLinks: [],
});
const docOf = (text: string) =>
  ({ version: 7, title: "t", pages: [page(text)], source: "human", createdAt: "", modifiedAt: "" }) as unknown as GraphiumDocument;

describe("instrument_run_adopt", () => {
  it("書き手は instrument（装置名）、used は instrument-run:<id>", async () => {
    const doc = await recordRevision(docOf("b"), page("a") as never, "instrument_run_adopt", {
      agentLabel: "焼結炉 A",
      sources: ["instrument-run:r1"],
      force: true,
    });
    const p = doc.documentProvenance!;
    expect(p.activities[0]).toMatchObject({ type: "instrument_run_adopt", used: ["instrument-run:r1"] });
    expect(p.agents[0]).toMatchObject({ type: "instrument", label: "焼結炉 A" });
    expect(p.agents[0].id.startsWith("agent_instrument_")).toBe(true);
  });

  it("日本語だけ違う装置名は別の agent になる（ID が潰れても混ざらない）", async () => {
    let doc = await recordRevision(docOf("b"), page("a") as never, "instrument_run_adopt", { agentLabel: "炉 A", force: true });
    doc = await recordRevision(doc, page("b") as never, "instrument_run_adopt", { agentLabel: "炉 B", force: true });
    const agents = doc.documentProvenance!.agents;
    expect(agents.map((a) => a.label)).toEqual(["炉 A", "炉 B"]);
    expect(new Set(agents.map((a) => a.id)).size).toBe(2);
  });

  it("人の操作には数えない（ホームの更新に出ない）が、AI 書き換え前の版は取る", async () => {
    expect(isHumanActivityType("instrument_run_adopt")).toBe(false);
    expect(agentTypeForActivity("instrument_run_adopt")).toBe("instrument");
    expect(agentTypeForActivity("ai_revision_adopt")).toBe("ai");
    expect(agentTypeForActivity("human_edit")).toBe("human");
    const doc = await recordRevision(docOf("b"), null, "instrument_run_adopt", { agentLabel: "炉", force: true });
    expect(hasHumanEditHistory(doc.documentProvenance)).toBe(true);
    expect(activityTypeLabelKey("instrument_run_adopt")).toBe("history.type.instrumentRunAdopt");
  });

  it("W3C の書き出しでは prov:SoftwareAgent になる。人・AI は今までどおり", async () => {
    let doc = await recordRevision(docOf("a"), null, "human_edit", { force: true });
    doc = await recordRevision(doc, page("a") as never, "instrument_run_adopt", { agentLabel: "炉", force: true });
    const nodes = convertDocumentProvenance(buildDocumentProvenanceBundle(doc.documentProvenance!)!);
    const agents = nodes.filter((n) => n["@type"] === "Agent" || (Array.isArray(n["@type"]) && n["@type"].includes("Agent")));
    const inst = agents.find((n) => n["graphium:agentType"] === "instrument")!;
    const human = agents.find((n) => n["graphium:agentType"] === "human")!;
    expect(inst["@type"]).toEqual(["Agent", "prov:SoftwareAgent"]);
    expect(human["@type"]).toBe("Agent");
  });
});
