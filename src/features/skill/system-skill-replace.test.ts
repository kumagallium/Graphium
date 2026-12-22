// 同梱のスキルを既定の本文で置き換える 3 つの経路が、このアプリが知らないものを残すか
//
// 経路: 既定に戻す／Knowledge Schema の言語の切り替え／起動時の自動更新。
// 見本は lib/document-unknown-fields.test-helpers.ts（知らない欄・2 ページ目以降・新しい版の番号）。
// 知っている欄の扱いは、直す前の組み立て（下の legacy*）と同じであることも固定する。

import { describe, it, expect } from "vitest";
import type { GraphiumDocument, GraphiumPage } from "../../lib/document-types";
import { migrateToLatest } from "../../lib/document-migration";
import { BASE_DOCUMENT_VERSION, MAX_DOCUMENT_VERSION } from "../../lib/document-version";
import { FUTURE_VERSION, lostFutureFields, withFutureFields } from "../../lib/document-unknown-fields.test-helpers";
import {
  buildSyncedSystemSkillMeta,
  buildSystemSkillDocument,
  extractSkillPrompt,
  resolveSystemSkillDefinition,
} from "./skill-service";
import { SYSTEM_SKILLS, type SystemSkillDefinition, type SystemSkillId } from "./system-skills";
import {
  buildAutoUpdatedSystemSkillDocument,
  buildLanguageSwitchedSystemSkillDocument,
  buildResetSystemSkillDocument,
} from "./system-skill-replace";

const clone = <T>(value: T): T => structuredClone(value);

function definition(id: SystemSkillId, language?: "ja" | "en"): SystemSkillDefinition {
  return resolveSystemSkillDefinition(SYSTEM_SKILLS.find((skill) => skill.id === id)!, language);
}

/** 同梱の既定のすべて（Knowledge Schema は 2 つの言語） */
const ALL_DEFINITIONS: Array<[string, SystemSkillDefinition]> = [
  ["default-voice-ja", definition("default-voice-ja")],
  ["default-voice-en", definition("default-voice-en")],
  ["knowledge-schema (ja)", definition("knowledge-schema", "ja")],
  ["knowledge-schema (en)", definition("knowledge-schema", "en")],
];

const PROVENANCE = { agents: [], activities: [], revisions: [] } as unknown as GraphiumDocument["documentProvenance"];

const paragraph = (id: string, text: string) => ({
  id,
  type: "paragraph",
  props: {},
  content: [{ type: "text", text, styles: {} }],
  children: [],
});

/**
 * 保存してあって、読み込んだ形のスキル（利用者が題・説明・取り込みの設定・本文を変えたもの）。
 * 読み込みは移行を通るので、版の番号は今の版になっている。
 */
async function storedSkill(def: SystemSkillDefinition): Promise<GraphiumDocument> {
  const base = await buildSystemSkillDocument(def);
  return migrateToLatest({
    ...base,
    title: "利用者が変えた題",
    pages: [
      {
        ...base.pages[0],
        title: "利用者が変えた題",
        blocks: [...base.pages[0].blocks, paragraph("user-block", "利用者が足した行")],
      },
    ],
    documentProvenance: PROVENANCE,
    skillMeta: {
      ...base.skillMeta!,
      description: "利用者が変えた説明",
      availableForIngest: !def.availableForIngest,
      createdAt: "2026-01-01T00:00:00.000Z",
    },
    createdAt: "2026-01-01T00:00:00.000Z",
    modifiedAt: "2026-02-01T00:00:00.000Z",
  });
}

/** 未編集のまま、古い既定の版で保存してあるスキル（起動時の自動更新の対象） */
async function outdatedSkill(def: SystemSkillDefinition): Promise<GraphiumDocument> {
  const base = await buildSystemSkillDocument(def);
  return migrateToLatest({
    ...base,
    documentProvenance: PROVENANCE,
    skillMeta: { ...base.skillMeta!, systemSkillVersion: def.version - 1, createdAt: "2026-01-01T00:00:00.000Z" },
    createdAt: "2026-01-01T00:00:00.000Z",
    modifiedAt: "2026-02-01T00:00:00.000Z",
  });
}

// ── 直す前の組み立て（hooks/use-file-manager.ts に直接書いてあったもの）──

function legacyReset(fresh: GraphiumDocument, prevDoc: GraphiumDocument): GraphiumDocument {
  return {
    ...fresh,
    createdAt: prevDoc.createdAt,
    documentProvenance: prevDoc.documentProvenance,
    skillMeta: { ...fresh.skillMeta!, createdAt: prevDoc.skillMeta?.createdAt ?? fresh.skillMeta!.createdAt },
  };
}

function legacyLanguageSwitch(fresh: GraphiumDocument, previous: GraphiumDocument): GraphiumDocument {
  return {
    ...previous,
    title: fresh.title,
    pages: fresh.pages,
    modifiedAt: fresh.modifiedAt,
    skillMeta: {
      ...fresh.skillMeta!,
      createdAt: previous.skillMeta!.createdAt,
    },
  };
}

function legacyAutoUpdate(
  fresh: GraphiumDocument,
  doc: GraphiumDocument,
  def: SystemSkillDefinition,
  modifiedAt: string,
): GraphiumDocument {
  return {
    ...doc,
    pages: [{ ...fresh.pages[0], id: doc.pages[0]?.id ?? fresh.pages[0].id, title: doc.title }],
    skillMeta: buildSyncedSystemSkillMeta(doc.skillMeta!, def, fresh.skillMeta!.defaultPromptHash!),
    modifiedAt,
  };
}

/** 先頭ページの ID を変えた写し（2 ページ目以降が、先頭ページを ID で指している場合を作る） */
function withFirstPageId(doc: GraphiumDocument, id: string): GraphiumDocument {
  return { ...doc, pages: [{ ...doc.pages[0], id }, ...doc.pages.slice(1)] };
}

describe("利用者が付けた用途（purposes）の引き継ぎ", () => {
  it("既定に戻しても、言語を切り替えても、purposes と旧い版向けの欄が消えない", async () => {
    const def = definition("default-voice-ja");
    const stored = await storedSkill(def);
    const withPurposes: GraphiumDocument = {
      ...stored,
      skillMeta: { ...stored.skillMeta!, purposes: ["procedure", "summary"], availableForIngest: false },
    };
    const reset = buildResetSystemSkillDocument(await buildSystemSkillDocument(def), withPurposes);
    expect(reset.skillMeta?.purposes).toEqual(["procedure", "summary"]);
    expect(reset.skillMeta?.availableForIngest).toBe(false);
    const ks = definition("knowledge-schema", "en");
    const switched = buildLanguageSwitchedSystemSkillDocument(await buildSystemSkillDocument(ks), withPurposes);
    expect(switched.skillMeta?.purposes).toEqual(["procedure", "summary"]);
  });

  it("昔のスキル（purposes が無い）には欄を足さない", async () => {
    const def = definition("default-voice-ja");
    const reset = buildResetSystemSkillDocument(await buildSystemSkillDocument(def), await storedSkill(def));
    expect("purposes" in (reset.skillMeta ?? {})).toBe(false);
  });
});

describe("既定に戻す（buildResetSystemSkillDocument）", () => {
  it.each(ALL_DEFINITIONS)("%s: 見本に足したものを、すべて残す", async (_name, def) => {
    const seeded = withFutureFields(await storedSkill(def));
    const next = buildResetSystemSkillDocument(await buildSystemSkillDocument(def), seeded);
    expect(lostFutureFields(next, seeded)).toEqual([]);
  });

  it("知っている欄は既定に戻り、作成日時と来歴だけを引き継ぐ（見本を足した文書でも同じ）", async () => {
    const def = definition("knowledge-schema", "ja");
    const fresh = await buildSystemSkillDocument(def);
    for (const previous of [await storedSkill(def), withFutureFields(await storedSkill(def))]) {
      const next = buildResetSystemSkillDocument(fresh, previous);
      expect(next.title).toBe(def.title);
      expect(next.source).toBe("skill");
      expect(next.modifiedAt).toBe(fresh.modifiedAt);
      expect(next.pages[0].title).toBe(def.title);
      expect(next.pages[0].blocks).toEqual(fresh.pages[0].blocks);
      expect(extractSkillPrompt(next)).toBe(extractSkillPrompt(fresh));
      expect(JSON.stringify(next.pages[0])).not.toContain("利用者が足した行");
      expect(next.createdAt).toBe("2026-01-01T00:00:00.000Z");
      expect(next.documentProvenance).toBe(previous.documentProvenance);
      expect(next.skillMeta).toMatchObject({
        description: def.description,
        availableForIngest: def.availableForIngest,
        createdAt: "2026-01-01T00:00:00.000Z",
        systemSkillId: def.id,
        language: "ja",
        systemSkillVersion: def.version,
        defaultPromptHash: fresh.skillMeta!.defaultPromptHash,
      });
    }
  });

  it("知らないものが無ければ、直す前の組み立てと同じ文書になる（版の番号を除く）", async () => {
    for (const [, def] of ALL_DEFINITIONS) {
      const fresh = await buildSystemSkillDocument(def);
      const previous = await storedSkill(def);
      const next = buildResetSystemSkillDocument(fresh, previous);
      expect(next).toEqual({ ...legacyReset(fresh, previous), version: BASE_DOCUMENT_VERSION });
    }
  });

  it("版の番号は、置き換える前の文書が上限より新しいときだけ下げない。上限以下（6・7）は本文から計算するので持ち越さない", async () => {
    const def = definition("default-voice-ja");
    // 既定の文書は、ふつうの番号（6）で書かれる
    const fresh = await buildSystemSkillDocument(def);
    const stored = await storedSkill(def);
    expect(fresh.version).toBe(BASE_DOCUMENT_VERSION);

    expect(buildResetSystemSkillDocument(fresh, stored).version).toBe(BASE_DOCUMENT_VERSION);
    expect(buildResetSystemSkillDocument(fresh, { ...stored, version: FUTURE_VERSION } as unknown as GraphiumDocument).version).toBe(
      FUTURE_VERSION,
    );
    // 置き換える前が 7（上限）なら、持ち越さない。書く番号は書くときに本文から付け直す
    const atMax = { ...stored, version: MAX_DOCUMENT_VERSION } as unknown as GraphiumDocument;
    expect(buildResetSystemSkillDocument(fresh, atMax).version).toBe(BASE_DOCUMENT_VERSION);
    // 置き換える前が、既定の文書と同じ番号・それより古い番号・番号なし
    const sameAsFresh = { ...stored, version: fresh.version };
    expect(buildResetSystemSkillDocument(fresh, sameAsFresh)).toEqual(legacyReset(fresh, sameAsFresh));
    const older = { ...stored, version: 1 as const };
    expect(buildResetSystemSkillDocument(fresh, older).version).toBe(fresh.version);
    const { version: _dropped, ...withoutVersion } = stored;
    expect(buildResetSystemSkillDocument(fresh, withoutVersion as GraphiumDocument).version).toBe(fresh.version);
  });

  it("今の版の文書が持つ 2 ページ目以降は、読み込み直しても変わらない（番号を下げると、移行がもう一度かかる）", async () => {
    const def = definition("default-voice-ja");
    const fresh = await buildSystemSkillDocument(def);
    // 今の版の「result」は、見出しの段階のラベル。版 3 までの「result」とは意味が違い、
    // 版 4 への移行は「result」を「output」へ書き換える
    const secondPage = {
      id: "page-2",
      title: "付録",
      blocks: [{ id: "h-1", type: "heading", props: { level: 2 }, content: [], children: [] }],
      labels: { "h-1": "result" },
      provLinks: [],
      knowledgeLinks: [],
    } as unknown as GraphiumPage;
    const stored = await storedSkill(def);
    const previous: GraphiumDocument = { ...stored, pages: [stored.pages[0], secondPage] };

    const next = buildResetSystemSkillDocument(fresh, previous);
    expect(next.version).toBe(BASE_DOCUMENT_VERSION);
    expect(next.pages).toHaveLength(2);
    const reloaded = migrateToLatest(JSON.parse(JSON.stringify(next)) as GraphiumDocument);
    expect(reloaded.pages[1]).toEqual(secondPage);

    // この見本が、番号を古い値（2）に下げると壊れる形であること（直す前の Reset は、古い既定の文書の番号で書いていた）
    const lowered = migrateToLatest(JSON.parse(JSON.stringify({ ...next, version: 2 })) as GraphiumDocument);
    expect(lowered.pages[1]).not.toEqual(secondPage);
  });

  it("先頭ページの ID: 2 ページ目以降が無ければ既定のもの、あれば置き換える前のまま", async () => {
    const def = definition("knowledge-schema", "en");
    const fresh = await buildSystemSkillDocument(def);
    const stored = withFirstPageId(await storedSkill(def), "first-page");

    expect(buildResetSystemSkillDocument(fresh, stored).pages[0].id).toBe(fresh.pages[0].id);

    const seeded = withFirstPageId(withFutureFields(await storedSkill(def)), "first-page");
    const next = buildResetSystemSkillDocument(fresh, seeded);
    expect(next.pages[0].id).toBe("first-page");
    expect(lostFutureFields(next, seeded)).toEqual([]);
  });

  it("skillMeta: 知っている欄は既定の値になり、知らない欄だけが残る", async () => {
    const def = definition("default-voice-en");
    const fresh = await buildSystemSkillDocument(def);
    const stored = await storedSkill(def);
    const previous = {
      ...stored,
      skillMeta: { ...stored.skillMeta!, futurePinned: true, systemSkillVersion: 0, defaultPromptHash: "stale" },
    } as unknown as GraphiumDocument;

    const next = buildResetSystemSkillDocument(fresh, previous);
    expect(next.skillMeta).toEqual({ ...fresh.skillMeta, createdAt: "2026-01-01T00:00:00.000Z", futurePinned: true });
  });

  it("置き換える前の文書が無ければ（読めなかったとき）、既定の文書をそのまま返す", async () => {
    const fresh = await buildSystemSkillDocument(definition("default-voice-ja"));
    expect(buildResetSystemSkillDocument(fresh, undefined)).toBe(fresh);
    expect(buildResetSystemSkillDocument(fresh, null)).toBe(fresh);
  });

  it("入力を書き換えない", async () => {
    const def = definition("knowledge-schema", "ja");
    const fresh = await buildSystemSkillDocument(def);
    const seeded = withFutureFields(await storedSkill(def));
    const freshBefore = clone(fresh);
    const seededBefore = clone(seeded);
    buildResetSystemSkillDocument(fresh, seeded);
    expect(fresh).toEqual(freshBefore);
    expect(seeded).toEqual(seededBefore);
  });
});

describe("Knowledge Schema の言語の切り替え（buildLanguageSwitchedSystemSkillDocument）", () => {
  const directions: Array<["ja" | "en", "ja" | "en"]> = [
    ["ja", "en"],
    ["en", "ja"],
  ];

  it.each(directions)("%s → %s: 見本に足したものを、すべて残す", async (from, to) => {
    const seeded = withFutureFields(await storedSkill(definition("knowledge-schema", from)));
    const fresh = await buildSystemSkillDocument(definition("knowledge-schema", to));
    const next = buildLanguageSwitchedSystemSkillDocument(fresh, seeded);
    expect(lostFutureFields(next, seeded)).toEqual([]);
    expect(next.skillMeta?.language).toBe(to);
  });

  it("題・先頭ページ・skillMeta は切り替え先の既定になり、ほかの欄は置き換える前のまま（見本を足した文書でも同じ）", async () => {
    const target = definition("knowledge-schema", "en");
    const fresh = await buildSystemSkillDocument(target);
    const stored = { ...(await storedSkill(definition("knowledge-schema", "ja"))), fullWidth: true };
    for (const previous of [stored, withFutureFields(stored)]) {
      const next = buildLanguageSwitchedSystemSkillDocument(fresh, previous);
      expect(next.title).toBe(target.title);
      expect(next.modifiedAt).toBe(fresh.modifiedAt);
      expect(next.pages[0].blocks).toEqual(fresh.pages[0].blocks);
      expect(extractSkillPrompt(next)).toBe(extractSkillPrompt(fresh));
      expect(JSON.stringify(next.pages[0])).not.toContain("利用者が足した行");
      expect(next.skillMeta).toMatchObject({ ...fresh.skillMeta, createdAt: "2026-01-01T00:00:00.000Z" });
      expect(next.createdAt).toBe("2026-01-01T00:00:00.000Z");
      expect(next.documentProvenance).toBe(previous.documentProvenance);
      expect(next.fullWidth).toBe(true);
      expect(next.version).toBe(previous.version);
    }
  });

  it("知らないものが無ければ、直す前の組み立てと同じ文書になる", async () => {
    for (const [from, to] of directions) {
      const previous = await storedSkill(definition("knowledge-schema", from));
      const fresh = await buildSystemSkillDocument(definition("knowledge-schema", to));
      expect(buildLanguageSwitchedSystemSkillDocument(fresh, previous)).toEqual(legacyLanguageSwitch(fresh, previous));
    }
  });

  it("先頭ページの ID: 2 ページ目以降が無ければ既定のもの、あれば置き換える前のまま", async () => {
    const fresh = await buildSystemSkillDocument(definition("knowledge-schema", "en"));
    const stored = withFirstPageId(await storedSkill(definition("knowledge-schema", "ja")), "first-page");
    expect(buildLanguageSwitchedSystemSkillDocument(fresh, stored).pages[0].id).toBe(fresh.pages[0].id);

    const seeded = withFirstPageId(withFutureFields(await storedSkill(definition("knowledge-schema", "ja"))), "first-page");
    const next = buildLanguageSwitchedSystemSkillDocument(fresh, seeded);
    expect(next.pages[0].id).toBe("first-page");
    expect(lostFutureFields(next, seeded)).toEqual([]);
  });

  it("入力を書き換えない", async () => {
    const fresh = await buildSystemSkillDocument(definition("knowledge-schema", "en"));
    const seeded = withFutureFields(await storedSkill(definition("knowledge-schema", "ja")));
    const freshBefore = clone(fresh);
    const seededBefore = clone(seeded);
    buildLanguageSwitchedSystemSkillDocument(fresh, seeded);
    expect(fresh).toEqual(freshBefore);
    expect(seeded).toEqual(seededBefore);
  });
});

describe("起動時の自動更新（buildAutoUpdatedSystemSkillDocument）", () => {
  const NOW = "2026-12-04T00:00:00.000Z";

  it.each(ALL_DEFINITIONS)("%s: 見本に足したものを、すべて残す", async (_name, def) => {
    const seeded = withFutureFields(await outdatedSkill(def));
    const next = buildAutoUpdatedSystemSkillDocument(await buildSystemSkillDocument(def), seeded, def, NOW);
    expect(lostFutureFields(next, seeded)).toEqual([]);
  });

  it("本文だけを新しい既定にし、題・説明・取り込みの設定・作成日時・来歴は利用者の状態のまま（見本を足した文書でも同じ）", async () => {
    const def = definition("knowledge-schema", "ja");
    const fresh = await buildSystemSkillDocument(def);
    const outdated = await outdatedSkill(def);
    const stored: GraphiumDocument = {
      ...outdated,
      title: "利用者が変えた題",
      pages: [{ ...outdated.pages[0], id: "first-page", blocks: [paragraph("old-body", "古い既定の本文")] }],
      skillMeta: { ...outdated.skillMeta!, description: "利用者が変えた説明", availableForIngest: !def.availableForIngest },
    };
    for (const current of [stored, withFutureFields(stored)]) {
      const next = buildAutoUpdatedSystemSkillDocument(fresh, current, def, NOW);
      expect(next.title).toBe("利用者が変えた題");
      expect(next.pages[0].id).toBe("first-page");
      expect(next.pages[0].title).toBe("利用者が変えた題");
      expect(next.pages[0].blocks).toEqual(fresh.pages[0].blocks);
      expect(extractSkillPrompt(next)).toBe(extractSkillPrompt(fresh));
      expect(JSON.stringify(next.pages[0])).not.toContain("古い既定の本文");
      expect(next.modifiedAt).toBe(NOW);
      expect(next.createdAt).toBe("2026-01-01T00:00:00.000Z");
      expect(next.documentProvenance).toBe(current.documentProvenance);
      expect(next.version).toBe(current.version);
      expect(next.skillMeta).toMatchObject({
        description: "利用者が変えた説明",
        availableForIngest: !def.availableForIngest,
        createdAt: "2026-01-01T00:00:00.000Z",
        systemSkillId: def.id,
        language: "ja",
        systemSkillVersion: def.version,
        defaultPromptHash: fresh.skillMeta!.defaultPromptHash,
      });
    }
  });

  it("知らないものが無ければ、直す前の組み立てと同じ文書になる", async () => {
    for (const [, def] of ALL_DEFINITIONS) {
      const fresh = await buildSystemSkillDocument(def);
      const current = await outdatedSkill(def);
      expect(buildAutoUpdatedSystemSkillDocument(fresh, current, def, NOW)).toEqual(
        legacyAutoUpdate(fresh, current, def, NOW),
      );
    }
  });

  it("入力を書き換えない", async () => {
    const def = definition("default-voice-en");
    const fresh = await buildSystemSkillDocument(def);
    const seeded = withFutureFields(await outdatedSkill(def));
    const freshBefore = clone(fresh);
    const seededBefore = clone(seeded);
    buildAutoUpdatedSystemSkillDocument(fresh, seeded, def, NOW);
    expect(fresh).toEqual(freshBefore);
    expect(seeded).toEqual(seededBefore);
  });
});

describe("既定の文書は、移行をかけても変わらない（置き換える前の文書の版の番号を付けてよい根拠）", () => {
  it.each(ALL_DEFINITIONS)("%s", async (_name, def) => {
    const fresh = await buildSystemSkillDocument(def);
    const migrated = migrateToLatest(clone(fresh));
    expect(migrated).toEqual({ ...fresh, version: BASE_DOCUMENT_VERSION });
  });
});

describe("置き換えたあとの文書を保存して読み込み直しても、見本に足したものは欠けない", () => {
  it("3 つの経路とも", async () => {
    const reload = (doc: GraphiumDocument) => migrateToLatest(JSON.parse(JSON.stringify(doc)) as GraphiumDocument);
    const ja = definition("knowledge-schema", "ja");
    const en = definition("knowledge-schema", "en");

    const stored = withFutureFields(await storedSkill(ja));
    expect(lostFutureFields(reload(buildResetSystemSkillDocument(await buildSystemSkillDocument(ja), stored)), stored)).toEqual([]);
    expect(
      lostFutureFields(reload(buildLanguageSwitchedSystemSkillDocument(await buildSystemSkillDocument(en), stored)), stored),
    ).toEqual([]);

    const outdated = withFutureFields(await outdatedSkill(ja));
    expect(
      lostFutureFields(
        reload(buildAutoUpdatedSystemSkillDocument(await buildSystemSkillDocument(ja), outdated, ja, "2026-12-04T00:00:00.000Z")),
        outdated,
      ),
    ).toEqual([]);
  });
});
