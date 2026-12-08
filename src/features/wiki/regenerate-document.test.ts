// ナレッジの再生成で書く文書の組み立て（洞察 = atom・知見 = claim）
//
// 固定するもの:
//   - このアプリが知らない欄・2 ページ目以降・新しい版の番号が残る（lib/document-unknown-fields.test-helpers）
//   - 生成器が作らない管理の欄（共有の印・派生元・チャットなど）が残る
//   - 生成する欄は新しい値になる
//   - 知らないものも管理の欄も無い文書では、直す前の組み立て（下の legacy*）と同じ結果になる
//   - 入力を書き換えない

import { describe, expect, it } from "vitest";
import type { DecisionFrame, GraphiumDocument, WikiMeta } from "../../lib/document-types";
import { migrateToLatest } from "../../lib/document-migration";
import { BASE_DOCUMENT_VERSION, MAX_DOCUMENT_VERSION } from "../../lib/document-version";
import { FUTURE_VERSION, lostFutureFields, withFutureFields } from "../../lib/document-unknown-fields.test-helpers";
import type { AsterismSettings } from "../settings/store";
import { applyAsterismDefaults } from "./asterism-link";
import { mergeFrame } from "./merge-frame";
import {
  REGENERATE_FIELD_POLICY,
  buildRegeneratedAtomDocument,
  buildRegeneratedWikiDocument,
} from "./regenerate-document";
import { buildAtomDocument, buildWikiDocument } from "./wiki-service";

const clone = <T>(value: T): T => structuredClone(value);

const ASTERISM: AsterismSettings = {
  vocabBaseIri: "https://example.org/vocab/",
  typeSlugs: { observation: "obs", interpretation: "int", rule: "rule", judgment: "jdg" },
};

const PROVENANCE = { agents: [], activities: [], revisions: [] } as unknown as GraphiumDocument["documentProvenance"];

/** 管理の欄の見本（REGENERATE_FIELD_POLICY の carried すべて。下のテストで取りこぼしを確かめる） */
const MANAGED_FIELDS = {
  chats: [{ id: "chat-1", title: "相談", messages: [] }],
  sharedRef: { id: "shared-1", type: "knowledge", sharedAt: "2026-03-01T00:00:00.000Z", hash: "h1", bodyHash: "b1" },
  forkedFrom: { sharedId: "s0", hash: "h0", authorName: "A", authorEmail: "a@example.org", forkedAt: "2026-02-01T00:00:00.000Z" },
  templateFrom: { sharedId: "t0", hash: "ht" },
  fullWidth: true,
  paperSize: "a4",
  noteContexts: ["ctx-1"],
  kind: "plan",
  partOfPlanNoteId: "plan-1",
  importSource: { kind: "kindle" },
  sourceDate: "2026-01-02",
  sourceDateKind: "published",
  derivedFromNoteId: "note-7",
  derivedFromBlockId: "block-7",
  sourceUrl: "https://example.org/a",
  sourceFetchedAt: "2026-01-03T00:00:00.000Z",
  sourceTitle: "資料の題",
  sourceTextFileId: "txt-1",
  sourcePdfFileId: "pdf-1",
  sourcePdfName: "a.pdf",
  sourceDocumentFileId: "doc-1",
  sourceDocumentName: "a.docx",
} as unknown as Partial<GraphiumDocument>;

const paragraph = (id: string, text: string) => ({
  id,
  type: "paragraph",
  props: {},
  content: [{ type: "text", text, styles: {} }],
  children: [],
});

const decisionFrame: DecisionFrame = {
  triggerClaimIds: ["c1"],
  action: "測る",
  rationale: "人が書いた理由",
  rationaleBy: "human",
  reviewState: "confirmed",
} as DecisionFrame;

/** 元の文書（読み込んだ形。版は移行済みで最新） */
function previousDoc(kind: "atom" | "claim", opts: { managed?: boolean } = {}): GraphiumDocument {
  const wikiMeta = {
    kind,
    derivedFromNotes: ["note-a", "note-b"],
    derivedFromChats: ["chat-9"],
    generatedAt: "2026-01-01T00:00:00.000Z",
    generatedBy: { model: "old-model", version: "1.0.0" },
    lastIngestedAt: "2026-01-02T00:00:00.000Z",
    language: "ja",
    derivedFromClaims: ["claim-1", "claim-2"],
    conflictsWith: ["other-atom"],
    ...(kind === "claim" ? { decisionFrame } : {}),
  } as WikiMeta;
  return {
    version: BASE_DOCUMENT_VERSION,
    title: "元の題",
    pages: [
      {
        id: "main",
        title: "元の題",
        blocks: [paragraph("old-1", "元の本文")],
        labels: {},
        provLinks: [],
        knowledgeLinks: [],
      },
    ],
    source: "ai",
    wikiMeta,
    generatedBy: { agent: "ai", sessionId: "old-session", model: "old-model" },
    documentProvenance: PROVENANCE,
    createdAt: "2026-01-01T00:00:00.000Z",
    modifiedAt: "2026-02-01T00:00:00.000Z",
    ...(opts.managed ? MANAGED_FIELDS : {}),
  } as GraphiumDocument;
}

/** 生成器が返す新しい文書の形（buildAtomDocument / buildWikiDocument と同じ欄だけ。版はふつうの番号 6） */
function freshDoc(kind: "atom" | "claim"): GraphiumDocument {
  return {
    version: BASE_DOCUMENT_VERSION,
    title: "新しい題",
    pages: [
      {
        id: "main",
        title: "新しい題",
        blocks: [paragraph("new-1", "新しい本文")],
        labels: {},
        provLinks: [],
        knowledgeLinks: [],
      },
    ],
    source: "ai",
    wikiMeta: {
      kind,
      derivedFromNotes: kind === "atom" ? [] : ["note-new"],
      derivedFromChats: [],
      generatedAt: "2026-12-01T00:00:00.000Z",
      generatedBy: { model: "gen-model", version: "1.0.0" },
      lastIngestedAt: "2026-12-01T00:00:00.000Z",
      language: "ja",
      ...(kind === "atom" ? { derivedFromClaims: ["claim-new"], confidence: 0.8 } : { level: "L1", status: "candidate" }),
    } as WikiMeta,
    generatedBy: { agent: "ai", sessionId: "wiki-new", model: "gen-model" },
    createdAt: "2026-12-01T00:00:00.000Z",
    modifiedAt: "2026-12-01T00:00:00.000Z",
  };
}

const MODIFIED_AT = "2026-12-06T00:00:00.000Z";

function atomInput(previous: GraphiumDocument) {
  return {
    newDoc: freshDoc("atom"),
    previous,
    derivedFromClaims: ["claim-1", "claim-2"],
    model: "regen-model",
    modifiedAt: MODIFIED_AT,
  };
}

function wikiInput(previous: GraphiumDocument) {
  return {
    newDoc: freshDoc("claim"),
    previous,
    derivedFromNotes: ["note-a", "note-b"],
    model: "regen-model",
    modifiedAt: MODIFIED_AT,
    asterism: ASTERISM,
    asterismEnabled: true,
  };
}

// ── 直す前の組み立て（note-app.tsx の regenerateWikiById にあった式を、そのまま写したもの） ──
function legacyAtom(input: ReturnType<typeof atomInput>): GraphiumDocument {
  const { newDoc, previous: doc, derivedFromClaims, model, modifiedAt } = input;
  return {
    ...newDoc,
    documentProvenance: doc.documentProvenance,
    createdAt: doc.createdAt ?? newDoc.createdAt,
    modifiedAt,
    wikiMeta: {
      ...newDoc.wikiMeta!,
      derivedFromClaims,
      conflictsWith: doc.wikiMeta?.conflictsWith,
      generatedBy: { model, version: "1.0.0" },
    },
  };
}

function legacyWiki(input: ReturnType<typeof wikiInput>): GraphiumDocument {
  const { newDoc, previous: doc, derivedFromNotes, model, modifiedAt, asterism, asterismEnabled } = input;
  return {
    ...newDoc,
    documentProvenance: doc.documentProvenance,
    createdAt: doc.createdAt ?? newDoc.createdAt,
    modifiedAt,
    wikiMeta: applyAsterismDefaults(
      mergeFrame(doc.wikiMeta, {
        ...newDoc.wikiMeta!,
        derivedFromNotes,
        derivedFromChats: doc.wikiMeta?.derivedFromChats ?? [],
        generatedBy: { model, version: "1.0.0" },
      }),
      asterism,
      asterismEnabled,
    ),
  };
}

const BRANCHES = [
  {
    name: "洞察（atom）",
    kind: "atom" as const,
    build: (previous: GraphiumDocument) => buildRegeneratedAtomDocument(atomInput(previous)),
    legacy: (previous: GraphiumDocument) => legacyAtom(atomInput(previous)),
  },
  {
    name: "知見（claim）",
    kind: "claim" as const,
    build: (previous: GraphiumDocument) => buildRegeneratedWikiDocument(wikiInput(previous)),
    legacy: (previous: GraphiumDocument) => legacyWiki(wikiInput(previous)),
  },
];

describe("ナレッジの再生成で書く文書", () => {
  it("分類表の carried が、管理の欄の見本とずれていない", () => {
    const carried = Object.entries(REGENERATE_FIELD_POLICY)
      .filter(([key, policy]) => policy === "carried" && key !== "documentProvenance" && key !== "createdAt")
      .map(([key]) => key)
      .sort();
    expect(Object.keys(MANAGED_FIELDS).sort()).toEqual(carried);
  });

  for (const b of BRANCHES) {
    describe(b.name, () => {
      it("知らないものも管理の欄も無い文書では、直す前の組み立てと完全に同じ", () => {
        const previous = previousDoc(b.kind);
        const next = b.build(previous);
        expect(next).toStrictEqual(b.legacy(previous));
        expect(JSON.stringify(next)).toBe(JSON.stringify(b.legacy(previous)));
        // 版は生成器の番号（ふつうの番号 6）のまま
        expect(next.version).toBe(BASE_DOCUMENT_VERSION);
      });

      it("知らない欄・2 ページ目以降が残る（文書・先頭ページ・wikiMeta）", () => {
        const seeded = withFutureFields(previousDoc(b.kind), { newerVersion: false });
        const next = b.build(seeded);
        expect(lostFutureFields(next, seeded)).toEqual([]);
        // 生成する欄は新しい値
        expect(next.title).toBe("新しい題");
        expect(next.pages[0].blocks).toEqual(freshDoc(b.kind).pages[0].blocks);
        expect(next.wikiMeta!.generatedBy).toEqual({ model: "regen-model", version: "1.0.0" });
        expect(next.modifiedAt).toBe(MODIFIED_AT);
        expect(next.generatedBy!.sessionId).toBe("wiki-new");
      });

      it("管理の欄が残る", () => {
        const previous = previousDoc(b.kind, { managed: true });
        const next = b.build(previous) as unknown as Record<string, unknown>;
        for (const [key, value] of Object.entries(MANAGED_FIELDS)) {
          expect(next[key], key).toEqual(value);
        }
        expect(next.documentProvenance).toBe(PROVENANCE);
        expect(next.createdAt).toBe("2026-01-01T00:00:00.000Z");
      });

      it("元に無い管理の欄は、キーも足さない", () => {
        const next = b.build(previousDoc(b.kind)) as unknown as Record<string, unknown>;
        for (const key of Object.keys(MANAGED_FIELDS)) {
          expect(Object.prototype.hasOwnProperty.call(next, key), key).toBe(false);
        }
        // 元に値が undefined で入っていても、足さない
        const withUndefined = { ...previousDoc(b.kind), sharedRef: undefined } as GraphiumDocument;
        expect(Object.prototype.hasOwnProperty.call(b.build(withUndefined), "sharedRef")).toBe(false);
      });

      it("知らない欄が元に無い文書では、版の番号を元の番号に書き換えない", () => {
        // 元が上限（7）でも、知らないものが無ければ、元の番号を持ち越さない（書くときに本文から付け直す）
        const previous = { ...previousDoc(b.kind), version: MAX_DOCUMENT_VERSION } as unknown as GraphiumDocument;
        expect(b.build(previous).version).toBe(BASE_DOCUMENT_VERSION);
      });

      it("知らないものを持つ文書では、元の番号のほうが大きければその番号で書く", () => {
        const seeded = withFutureFields(previousDoc(b.kind), { newerVersion: false });
        expect(b.build(seeded).version).toBe(BASE_DOCUMENT_VERSION);
        const newer = withFutureFields(previousDoc(b.kind));
        expect(newer.version).toBe(FUTURE_VERSION);
        expect(b.build(newer).version).toBe(FUTURE_VERSION);
      });

      it("元が小さければ生成器の番号で書く", () => {
        const seeded = withFutureFields({ ...previousDoc(b.kind), version: 1 } as GraphiumDocument, { newerVersion: false });
        expect(b.build({ ...seeded, version: 1 } as GraphiumDocument).version).toBe(BASE_DOCUMENT_VERSION);
      });

      it("入力を書き換えない", () => {
        const previous = withFutureFields({ ...previousDoc(b.kind, { managed: true }) }, { newerVersion: false });
        const input = b.kind === "atom" ? atomInput(previous) : wikiInput(previous);
        const before = clone(input);
        if (b.kind === "atom") buildRegeneratedAtomDocument(atomInput(previous));
        else buildRegeneratedWikiDocument(wikiInput(previous));
        expect(input.previous).toEqual(before.previous);
        expect(input.newDoc).toEqual(before.newDoc);
        // 上の before と同じ入力をもう一度組み立てても結果が変わらない（呼び出しが状態を持たない）
        expect(b.build(previous)).toEqual(b.build(previous));
      });
    });
  }

  it("洞察: derivedFromClaims と conflictsWith は呼び出し側の列・元の値になる", () => {
    const previous = previousDoc("atom");
    const next = buildRegeneratedAtomDocument({ ...atomInput(previous), derivedFromClaims: ["keep-1"] });
    expect(next.wikiMeta!.derivedFromClaims).toEqual(["keep-1"]);
    expect(next.wikiMeta!.conflictsWith).toEqual(["other-atom"]);
  });

  it("知見: frame は mergeFrame で既存と突き合わされ、wikiMeta の知らない欄が残る", () => {
    const previous = withFutureFields(previousDoc("claim"), { newerVersion: false });
    const next = buildRegeneratedWikiDocument(wikiInput(previous));
    expect(next.wikiMeta!.decisionFrame?.rationale).toBe("人が書いた理由");
    expect(next.wikiMeta!.derivedFromChats).toEqual(["chat-9"]);
    expect((next.wikiMeta as unknown as Record<string, unknown>).futureReview).toBeDefined();
  });
});

// 知らないものを持つ文書は元の番号（最新）で書く。そのとき先頭ページは生成器の作りたての
// ページなので、「生成器の文書は、移行をかけても版の番号のほかは変わらない」ことが前提になる。
// 生成器が移行の対象になる形（古い labels など）を返すようになったら、ここで落ちる。
describe("生成器の実物は、移行をかけても版の番号のほかは変わらない", () => {
  const withoutVersion = (doc: GraphiumDocument) => {
    const { version: _version, ...rest } = clone(doc);
    return rest;
  };

  it("buildAtomDocument", () => {
    const fresh = buildAtomDocument(
      { title: "洞察", body: "一段落目\n\n二段落目", derivedFromClaims: ["claim-a"], derivedFromConceptTitles: ["A"], confidence: 0.9 },
      "model-x",
      "ja",
      "self-id",
    );
    const migrated = migrateToLatest(clone(fresh), "self-id");
    expect(migrated.version).toBe(BASE_DOCUMENT_VERSION);
    expect(withoutVersion(migrated)).toStrictEqual(withoutVersion(fresh));
  });

  it("buildWikiDocument", () => {
    const fresh = buildWikiDocument(
      {
        kind: "claim",
        title: "知見",
        sections: [{ heading: "概要", content: "本文[[資料]]。" }],
        suggestedAction: "create",
        relatedClaims: [],
        externalReferences: [],
        confidence: 0.9,
      } as never,
      "document:d1",
      "model-x",
      "資料",
      undefined,
      "ja",
      [],
      "self-id",
      undefined,
      [{ id: "document:d1", title: "資料" }],
    )!;
    const migrated = migrateToLatest(clone(fresh), "self-id");
    expect(migrated.version).toBe(BASE_DOCUMENT_VERSION);
    expect(withoutVersion(migrated)).toStrictEqual(withoutVersion(fresh));
  });
});
