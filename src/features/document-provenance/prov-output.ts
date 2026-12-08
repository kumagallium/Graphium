// DocumentProvenance → PROV-JSON-LD Bundle 変換
// Content Provenance と分離して prov:Bundle として出力する

import type { DocumentProvenance } from "./types";

/** PROV-JSON-LD の Bundle 内ノード */
type ProvBundleNode = {
  "@id": string;
  "@type": string;
  [key: string]: any;
};

/** DocumentProvenance Bundle の型 */
export type DocumentProvenanceBundle = {
  "@type": "prov:Bundle";
  "@graph": ProvBundleNode[];
};

/** DocumentProvenance を PROV-JSON-LD Bundle に変換 */
export function buildDocumentProvenanceBundle(
  provenance: DocumentProvenance,
): DocumentProvenanceBundle | undefined {
  // 版・活動・作者の配列が欠けた来歴（外で作られた形）は、版が無いのと同じく束を作らない。
  // ここはノートを開いたときの手順の図の生成でも呼ばれるので、投げない
  if (!Array.isArray(provenance.revisions) || !Array.isArray(provenance.activities) || !Array.isArray(provenance.agents)) {
    return undefined;
  }
  if (provenance.revisions.length === 0) return undefined;

  const graph: ProvBundleNode[] = [];

  // prov:Agent ノード
  for (const agent of provenance.agents) {
    const agentNode: ProvBundleNode = {
      "@id": agent.id,
      "@type": "prov:Agent",
      "rdfs:label": agent.label,
      "graphium:agentType": agent.type,
    };
    if (agent.email) agentNode["foaf:mbox"] = agent.email;
    graph.push(agentNode);
  }

  // prov:Activity ノード
  for (const activity of provenance.activities) {
    const activityNode: ProvBundleNode = {
      "@id": activity.id,
      "@type": "prov:Activity",
      "graphium:editType": activity.type,
      "prov:startedAtTime": activity.startedAt,
      "prov:endedAtTime": activity.endedAt,
      "prov:wasAssociatedWith": { "@id": activity.wasAssociatedWith },
    };
    // 取り込みソース（Wiki 成長操作の由来ノート / Wiki / 外部ソース）
    if (activity.used && activity.used.length > 0) {
      activityNode["prov:used"] = activity.used.map((id) => ({ "@id": id }));
    }
    graph.push(activityNode);
  }

  // prov:Entity ノード（リビジョン）
  for (const revision of provenance.revisions) {
    const node: ProvBundleNode = {
      "@id": revision.id,
      "@type": "prov:Entity",
      "prov:generatedAtTime": revision.savedAt,
      "prov:wasGeneratedBy": { "@id": revision.wasGeneratedBy },
      "graphium:summary": revision.summary,
    };
    if (revision.wasDerivedFrom) {
      node["prov:wasDerivedFrom"] = { "@id": revision.wasDerivedFrom };
    }
    if (revision.driveRevisionId) {
      node["graphium:driveRevisionId"] = revision.driveRevisionId;
    }
    // 声から入った段落（声で書く・録音から入れる）。数と、段落ごとの記録。
    // summary にも同じ配列が入るが、集計しやすいよう数を属性に出し、段落ごとの記録は
    // graphium: の属性名で並べ直す（spokenAt / offsetMs は無ければ省く）
    const voice = revision.summary.voiceInputs;
    if (voice && voice.length > 0) {
      node["graphium:voiceInputCount"] = voice.length;
      node["graphium:voiceInputs"] = voice.map((v) => ({
        "graphium:blockId": v.blockId,
        "graphium:via": v.via,
        ...(v.spokenAt ? { "graphium:spokenAt": v.spokenAt } : {}),
        ...(v.offsetMs !== undefined ? { "graphium:offsetMs": v.offsetMs } : {}),
        ...(v.sourceFileId ? { "graphium:sourceFileId": v.sourceFileId } : {}),
        ...(v.tidiedByAi ? { "graphium:tidiedByAi": true } : {}),
      }));
    }
    // 紙の写真から入った段落。声と同じ形（sourceFileId / model / edited は無ければ省く）
    const paper = revision.summary.paperInputs;
    if (paper && paper.length > 0) {
      node["graphium:paperInputCount"] = paper.length;
      node["graphium:paperInputs"] = paper.map((p) => ({
        "graphium:blockId": p.blockId,
        ...(p.sourceFileId ? { "graphium:sourceFileId": p.sourceFileId } : {}),
        ...(p.model ? { "graphium:model": p.model } : {}),
        ...(p.edited ? { "graphium:edited": true } : {}),
        ...(p.cell ? { "graphium:cell": { "graphium:row": p.cell.row, "graphium:col": p.cell.col } } : {}),
      }));
    }
    node["graphium:contentHash"] = revision.contentHash;
    if (revision.prevContentHash) {
      node["graphium:prevContentHash"] = revision.prevContentHash;
    }
    graph.push(node);
  }

  return {
    "@type": "prov:Bundle",
    "@graph": graph,
  };
}
