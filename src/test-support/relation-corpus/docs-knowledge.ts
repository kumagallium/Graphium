// 見本: ナレッジ（知見・トピック・洞察・要約・回答）のページとスキルのページ

import type { WikiMeta } from "../../lib/document-types";
import { docOf, entry, heading, mention, para, refLink, txt, type CorpusDoc } from "./builders";

const GEN = "2026-03-03T09:00:00.000Z";

function wikiMeta(kind: WikiMeta["kind"], over: Partial<WikiMeta> = {}): WikiMeta {
  return {
    kind,
    derivedFromNotes: [],
    derivedFromChats: [],
    generatedAt: GEN,
    generatedBy: { model: "assistant-model", version: "1" },
    ...over,
  };
}

function wiki(id: string, title: string, meta: WikiMeta, blocks: unknown[], knowledgeLinks: ReturnType<typeof refLink>[] = []): CorpusDoc {
  const doc = docOf(title, blocks, { source: "ai", wikiMeta: meta }, { knowledgeLinks });
  return entry(id, doc, { dir: "wiki" });
}

export function knowledgeDocs(): CorpusDoc[] {
  return [
    // 知見: 出どころのノートと各種の外部資料
    wiki(
      "claim-gluten",
      "グルテンが粘りを作る",
      wikiMeta("claim", {
        derivedFromNotes: [
          "step-knead",
          "pdf:file-pdf-1",
          "url:https://example.com/article",
          "chat:chat-1",
          "memo:memo-1",
          "document:file-doc-1",
          "conversation:conv-claude-code-sess1",
        ],
        topicIds: ["topic-bread"],
        conflictsWith: ["claim-overproof"],
        level: "finding",
        status: "verified",
        evidenceSpan: "こねるとグルテンが形成される",
        procedureContext: { derivedFromNotes: ["step-knead", "step-proof"], keyTools: ["ボウル"] },
        asterism: { typeSlug: "dough-property", typeSlugBy: "auto", evidenceIris: ["https://example.com/evidence/1"] },
        // derivedFromNotes には無い ID（ここと sourceCheck にだけ現れる）
        passageContexts: [{ sourceId: "pdf:file-pdf-2", passage: "こねるとグルテンが形成される" }],
        sourceCheck: {
          verdict: "supported",
          entries: [
            { sourceId: "pdf:file-pdf-3", sourceKind: "pdf", verdict: "supported", rationale: "一節と一致" },
            { sourceId: "url:https://example.com/checked-only", sourceKind: "url", verdict: "supported", rationale: "一致" },
          ],
          checkedAt: GEN,
          checkedBy: "assistant-model",
          claimHash: "claim-hash-1",
        },
      }),
      [
        heading("h-c1", 2, "主張"),
        para("p-c1", txt("こねるとグルテンが形成され、生地に粘りが出る。"), mention("仕込み")),
        para("p-c2", txt("出典: "), mention("パンの本.pdf")),
      ],
      [
        refLink("ckl-1", "p-c1", "step-knead", { targetNoteTitle: "仕込み" }),
        refLink("ckl-2", "p-c2", "pdf:file-pdf-1", { targetNoteTitle: "パンの本.pdf", targetQuote: "こねるとグルテンが形成される" }),
        refLink("ckl-3", "p-c2", "conversation:conv-claude-code-sess1"),
      ],
    ),
    // ゴミ箱・アーカイブの知見（トピックに属し、トピックのメンバーでもある）
    entry(
      "claim-trashed",
      docOf("捨てた知見", [para("p-ct", txt("捨てた知見の本文"))], {
        source: "ai",
        wikiMeta: wikiMeta("claim", { derivedFromNotes: ["step-knead"], topicIds: ["topic-bread"] }),
      }, { knowledgeLinks: [refLink("ctk-1", "p-ct", "claim-gluten")] }),
      { dir: "wiki", trashed: true },
    ),
    entry(
      "claim-archived",
      docOf("しまった知見", [para("p-ca", txt("しまった知見の本文"))], {
        source: "ai",
        wikiMeta: wikiMeta("claim", { derivedFromNotes: ["note-a"], topicIds: ["topic-bread"], conflictsWith: ["claim-gluten"] }),
      }, { knowledgeLinks: [refLink("cak-1", "p-ca", "claim-gluten")] }),
      { dir: "wiki", archived: true },
    ),
    wiki(
      "claim-overproof",
      "過発酵は生地を弱くする",
      wikiMeta("claim", {
        derivedFromNotes: ["step-proof", "document:file-doc-1", "data:file-csv-1", "image:file-img-2", "shared:shared-9"],
        topicIds: ["topic-bread", "topic-missing"],
        conflictsWith: ["claim-gluten"],
        reconciledWith: ["claim-gluten"],
      }),
      [para("p-co-1", txt("発酵しすぎると生地が緩んで膨らみが悪くなる。"))],
    ),
    // トピック: 知見をまとめ、資料を直接読む。本文に出典の引用
    wiki(
      "topic-bread",
      "パンの発酵",
      wikiMeta("topic", {
        derivedFromNotes: ["note-a", "url:https://example.com/article"],
        derivedFromClaims: ["claim-gluten", "claim-overproof", "claim-trashed", "claim-archived"],
        topicType: "concept",
        topicMarkdown: "パンの発酵は温度で決まる。[[source:pdf:file-pdf-1|発酵は温度に左右される]] また [[source:url:https://example.com/article|生地は膨らむ]]。",
      }),
      [para("p-t1", txt("パンの発酵は温度で決まる。"))],
      [refLink("tkl-1", "p-t1", "claim-gluten"), refLink("tkl-2", "p-t1", "topic-other")],
    ),
    wiki(
      "topic-other",
      "ほかのトピック",
      wikiMeta("topic", { derivedFromClaims: ["claim-gone"], derivedFromNotes: ["memo:memo-1"] }),
      [para("p-t2", txt("つながりの先が存在しないトピック"))],
    ),
    // 洞察: 知見から作る。関連する洞察・引用したナレッジ
    wiki(
      "atom-temperature",
      "温度は発酵速度を決める",
      wikiMeta("atom", {
        derivedFromNotes: ["claim-gluten"],
        derivedFromClaims: ["claim-gluten", "claim-overproof"],
        citedKnowledgeIds: ["claim-gluten", "topic-bread"],
        topicIds: ["topic-bread"],
        relatedAtoms: [
          { atomId: "atom-absorbed", relationType: "shares-mechanism", citation: "同じ温度の話" },
          { atomId: "atom-time", relationType: "extends", citation: "時間との関係" },
        ],
        conflictsWith: ["atom-time"],
        backing: [{ source: "note", citation: "仕込みのノート", internalClaimId: "claim-gluten" }],
        decisionFrame: {
          triggerClaimIds: ["claim-gluten"],
          action: "温度を上げる",
          rationale: "速く膨らむ",
          rationaleRuleIds: ["claim-overproof"],
          outcomeClaimIds: ["claim-overproof"],
          reviewState: "confirmed",
        },
        atomType: "causal",
      }),
      [para("p-a1", txt("温度が高いと発酵は速くなる。"))],
      [refLink("akl-1", "p-a1", "claim-gluten")],
    ),
    wiki(
      "atom-time",
      "時間も発酵を決める",
      wikiMeta("atom", { derivedFromClaims: ["claim-overproof"], relatedAtoms: [{ atomId: "atom-temperature", relationType: "extends", citation: "温度との関係" }] }),
      [para("p-a2", txt("時間をかけると風味が出る。"))],
    ),
    // 要約（ノートの要約）
    wiki(
      "summary-knead",
      "仕込みの要約",
      wikiMeta("summary", { derivedFromNotes: ["step-knead"], skillsUsed: ["skill-summarize"] }),
      [para("p-s1", txt("粉と水を混ぜてこねる。"))],
    ),
    // 回答（資料を直接読んで書く）。本文に引用
    wiki(
      "answer-ferment",
      "発酵は何分？",
      wikiMeta("answer", { derivedFromNotes: ["pdf:file-pdf-1", "document:file-doc-1", "note-b"] }),
      [para("p-an1", txt("室温なら 60 分が目安。[[source:pdf:file-pdf-1|60 分前後]]"))],
      [refLink("anl-1", "p-an1", "pdf:file-pdf-1"), refLink("anl-2", "p-an1", "document:file-doc-1")],
    ),
    // スキルのページ
    entry(
      "skill-summarize",
      docOf("要約のスキル", [para("p-sk1", txt("ノートを 3 行で要約する"))], {
        source: "skill",
        skillMeta: { description: "要約", availableForIngest: true, createdAt: GEN, systemSkillId: "summarize" },
      }),
      { dir: "wiki" },
    ),
  ];
}
