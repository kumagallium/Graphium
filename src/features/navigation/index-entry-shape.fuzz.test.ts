// 見本のノートの全部の欄に型の合わない値を 1 つずつ入れて、
// 移行・索引・工程の索引の結果が型どおりになることを確かめる。
//
// 検査の定義（zod）は、整える関数を使い回さずにここに別に書く。

import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import type { GraphiumDocument } from "../../lib/document-types";
import { migrateToLatest } from "../../lib/document-migration";
import { buildCorpus } from "../../test-support/relation-corpus/corpus";
import { buildProcessEntry } from "../network-graph/process-index";
import { shapeProcessIndex } from "../network-graph/process-index-shape";
import { tryBuildIndexEntry } from "./index-file";
import { shapeIndex } from "./index-entry-shape";

const BAD_VALUES: unknown[] = [
  5,
  0,
  true,
  null,
  { a: 1 },
  [],
  ["x"],
  "",
  "__proto__",
  "constructor",
  "toString",
  "hasOwnProperty",
];

const MAX_DEPTH = 5;
const MAX_PATHS = 300;

// ── 厳しい検査 ──

const s = z.string();
const n = z.number();
const strs = z.array(s);
const label4 = z.enum(["material", "tool", "attribute", "output"]);

const entrySchema = z.strictObject({
  noteId: s.min(1),
  title: s,
  modifiedAt: s,
  fileModifiedAt: s.optional(),
  createdAt: s,
  editedAt: strs.optional(),
  headings: z.array(z.strictObject({ blockId: s, text: s, level: z.union([z.literal(2), z.literal(3)]) })),
  steps: z.array(z.strictObject({ blockId: s, text: s })).optional(),
  checklist: z
    .array(z.strictObject({ blockId: s, text: s, checked: z.boolean(), links: strs.optional() }))
    .optional(),
  labels: z.array(z.strictObject({ blockId: s, label: s, preview: s })),
  outgoingLinks: z.array(
    z.strictObject({
      targetNoteId: s,
      targetBlockId: s.optional(),
      layer: z.enum(["prov", "knowledge"]),
      via: z.literal("noteLink").optional(),
    }),
  ),
  derivedFromNoteId: s.optional(),
  templateFrom: z.strictObject({ kind: z.enum(["official", "user", "shared"]), id: s }).optional(),
  hasRecording: z.literal(true).optional(),
  source: z.enum(["human", "ai", "skill"]).optional(),
  wikiKind: z.enum(["summary", "claim", "atom", "synthesis", "topic", "answer"]).optional(),
  author: s.optional(),
  model: s.optional(),
  derivedFromNotes: strs.optional(),
  derivedFromClaims: strs.optional(),
  inlineLabels: z.array(z.strictObject({ blockId: s, label: label4, text: s, entityId: s })).optional(),
  calcValues: z.array(z.strictObject({ blockId: s, name: s, label: s.optional(), entityId: s })).optional(),
  deletedAt: s.optional(),
  archivedAt: s.optional(),
  importSourceHash: s.optional(),
  claimRole: z
    .array(z.enum(["finding", "decision", "anomaly", "question", "setup", "interpretation", "issue"]))
    .optional(),
  atomType: z
    .enum([
      "causal",
      "correlational",
      "mechanistic",
      "conditional",
      "definitional",
      "methodological",
      "observational",
      "boundary",
    ])
    .optional(),
  synthesisMode: z.enum(["deductive", "abductive", "analogical", "dialectic"]).optional(),
  hypothesisStatus: z.enum(["speculative", "tested", "confirmed", "refuted"]).optional(),
  theme: s.optional(),
  noteContexts: strs.optional(),
  kind: z.enum(["plan", "note"]).optional(),
  sourceDate: s.optional(),
  sourceDateKind: z.enum(["published", "presented", "recorded", "other"]).optional(),
  sharedEntryId: s.optional(),
  epistemicStatus: z.enum(["speculation", "interpretation", "observation", "established"]).optional(),
  rebuttalConditions: strs.optional(),
  backing: z
    .array(z.strictObject({ source: s, citation: s, url: s.optional(), internalClaimId: s.optional() }))
    .optional(),
  modalQualifier: z.enum(["necessarily", "probably", "possibly", "rarely"]).optional(),
  relatedAtoms: z
    .array(
      z.strictObject({
        atomId: s,
        relationType: z.enum([
          "extends",
          "is-special-case-of",
          "shares-mechanism",
          "shares-precondition",
          "contradicts",
          "applies-to-different-domain",
        ]),
        citation: s,
      }),
    )
    .optional(),
  ocrText: s.optional(),
  ocrAltText: s.optional(),
  annotationText: s.optional(),
});

const paramSchema = z.strictObject({ label: s, entityId: s.optional(), stage: n.optional() });
const linkSchema = z.looseObject({
  id: s,
  sourceBlockId: s,
  targetBlockId: s,
  type: s,
  layer: s,
  createdBy: s,
  targetNoteId: s.optional(),
  targetEntityLabel: s.optional(),
  targetNoteTitle: s.optional(),
  targetStepTitle: s.optional(),
});
const processSchema = z.strictObject({
  noteId: s.min(1),
  title: s,
  sourceModifiedAt: s,
  fileModifiedAt: s.optional(),
  projectedAt: s,
  graph: z.strictObject({
    steps: z.array(z.looseObject({ id: s, name: s, params: z.array(paramSchema) })),
    entities: z.array(
      z.looseObject({
        id: s,
        label: s,
        kind: z.enum(["material", "tool", "output", "block"]),
        entityId: s.optional(),
        rowIdentity: s.optional(),
        attrs: z.array(paramSchema),
      }),
    ),
    edges: z.array(
      z.looseObject({
        id: s,
        kind: z.enum(["used", "generates", "orderOnly", "external", "derived", "planned"]),
        source: s,
        target: s,
        linkType: s.optional(),
      }),
    ),
  }),
  crossNoteLinks: z.array(linkSchema).optional(),
  summary: z.strictObject({
    stepCount: n,
    materialCount: n,
    toolCount: n,
    outputCount: n,
    branching: z.boolean(),
  }),
  forkedFrom: z.strictObject({ noteId: s, title: s, forkedAt: s }).optional(),
});

// ── 見本 ──

const styled = (text: string, styles: Record<string, string> = {}) => ({ type: "text", text, styles });

/** 見本の束に無い欄まで総当たりに入れるためのノート */
const RICH_DOC = {
  version: 6,
  title: "全部入り",
  createdAt: "2026-01-01T00:00:00.000Z",
  modifiedAt: "2026-01-02T00:00:00.000Z",
  source: "human",
  kind: "plan",
  noteContexts: ["実験"],
  sourceDate: "2025-12",
  sourceDateKind: "published",
  derivedFromNoteId: "parent",
  noteLinks: [{ targetNoteId: "child", sourceBlockId: "s1", type: "derived_from" }],
  generatedBy: { agent: "a", sessionId: "s", model: "m", user: { username: "u" } },
  templateFrom: { sharedId: "tpl", hash: "h", title: "t", usedAt: "2026-01-01" },
  forkedFrom: { sharedId: "f", hash: "h", authorName: "n", authorEmail: "e", forkedAt: "x" },
  sharedRef: { id: "sh", type: "note", sharedAt: "x", hash: "h" },
  importSource: { path: "a.md", contentHash: "sha256:00", importedAt: "x" },
  documentProvenance: {
    revisions: [{ id: "r1", savedAt: "2026-01-01T00:00:00.000Z", wasGeneratedBy: "a1", summary: {} }],
    activities: [{ id: "a1", type: "human_edit" }],
    agents: [{ id: "g1", type: "human", label: "u" }],
  },
  pages: [
    {
      id: "main",
      title: "全部入り",
      labels: { h1: "procedure" },
      provLinks: [
        {
          id: "l1",
          sourceBlockId: "s1",
          targetBlockId: "s0",
          targetNoteId: "other",
          type: "informed_by",
          layer: "prov",
          createdBy: "human",
          targetEntityLabel: "粉末",
          targetNoteTitle: "前",
          targetStepTitle: "秤量",
        },
      ],
      knowledgeLinks: [],
      mediaInlineLabels: { img: { label: "material", entityId: "e9" } },
      blockAlignments: { img: "center" },
      mediaOcr: { img: { text: "読み取り", confidence: 90, lang: "jpn", extractedAt: "x" } },
      tableMeta: { tb: { caption: "表", columns: { 名前: ["note-link"] }, noteLinks: { a: "n-a" } } },
      blocks: [
        { id: "h1", type: "heading", props: { level: 2 }, content: [styled("見出し")], children: [] },
        {
          id: "s1",
          type: "step",
          props: {},
          content: [styled("焼成")],
          children: [
            {
              id: "p1",
              type: "paragraph",
              props: {},
              content: [styled("NaCl", { inlineMaterial: "e1" }), styled("炉", { inlineTool: "e2" })],
              children: [],
            },
            { id: "c1", type: "checkListItem", props: { checked: true }, content: [styled("確認")] },
          ],
        },
        { id: "img", type: "image", props: { url: "file:///a.png", name: "a.png" }, children: [] },
        {
          id: "tb",
          type: "table",
          props: {},
          content: { type: "tableContent", rows: [{ cells: [[styled("名前")]] }, { cells: [[styled("a")]] }] },
          children: [],
        },
      ],
    },
  ],
};

function samples(): [string, unknown][] {
  const raw = buildCorpus().raw;
  const picked = new Map<string, unknown>();
  const pick = (name: string, test: (d: any) => boolean) => {
    const found = raw.find((c) => !picked.has(c.id) && test(c.doc));
    if (found) picked.set(found.id, found.doc);
    else throw new Error(`見本が見つかりません: ${name}`);
  };
  pick("知見のページ", (d) => d.wikiMeta?.kind === "claim");
  pick("話題のページ", (d) => d.wikiMeta?.kind === "topic");
  pick("計画ノート", (d) => d.kind === "plan" || d.noteContexts?.includes("計画"));
  pick("表のノート", (d) => !!d.pages?.[0]?.tableMeta);
  pick("素材のノート", (d) => JSON.stringify(d).includes('"type":"image"'));
  pick("ステップのノート", (d) => JSON.stringify(d).includes('"type":"step"'));
  const demo = JSON.parse(readFileSync("public/demo/curry-ja.json", "utf8"));
  const demoDoc = findDoc(demo);
  return [["全部入り", RICH_DOC], ["見本の束", demoDoc], ...picked];
}

/** 見本の束の中の、いちばん大きいノート */
function findDoc(value: unknown): unknown {
  const found: unknown[] = [];
  const walk = (v: any) => {
    if (!v || typeof v !== "object") return;
    if (Array.isArray(v.pages)) found.push(v);
    else Object.values(v).forEach(walk);
  };
  walk(value);
  if (found.length === 0) throw new Error("見本の束にノートがありません");
  return found.sort((a, b) => JSON.stringify(b).length - JSON.stringify(a).length)[0];
}

type Path = (string | number)[];

function pathsOf(value: unknown): Path[] {
  const out: Path[] = [];
  // 浅いパスから順に集める
  let level: [unknown, Path][] = [[value, []]];
  for (let depth = 1; depth <= MAX_DEPTH && level.length > 0; depth++) {
    const next: [unknown, Path][] = [];
    for (const [v, path] of level) {
      if (!v || typeof v !== "object") continue;
      for (const [key, child] of Object.entries(v)) {
        const p: Path = [...path, Array.isArray(v) ? Number(key) : key];
        out.push(p);
        next.push([child, p]);
      }
    }
    level = next;
  }
  return out.slice(0, MAX_PATHS);
}

function withValue<T>(source: T, path: Path, value: unknown): T {
  const copy = JSON.parse(JSON.stringify(source)) as any;
  let target = copy;
  for (const key of path.slice(0, -1)) target = target[key];
  target[path[path.length - 1]] = JSON.parse(JSON.stringify(value));
  return copy as T;
}

const FILE = {
  id: "n1",
  name: "n1.graphium.json",
  modifiedTime: "2026-01-03T00:00:00.000Z",
  createdTime: "2026-01-01T00:00:00.000Z",
};

/**
 * ノートの形か（pages が配列で、空か、オブジェクトのページを 1 つは持つ）。
 * 実装の判定を使い回さず、ここに別に書く
 */
const noteShaped = (doc: unknown): boolean => {
  const pages = (doc as { pages?: unknown } | null)?.pages;
  return (
    Array.isArray(pages) &&
    (pages.length === 0 || pages.some((p) => typeof p === "object" && p !== null && !Array.isArray(p)))
  );
};

const problems = (schema: z.ZodType, value: unknown): string | null => {
  const result = schema.safeParse(value);
  return result.success ? null : JSON.stringify(result.error.issues.slice(0, 2));
};

describe("型の合わない値の総当たり", () => {
  it("ノートの欄: 移行・索引・工程の索引が落ちず、型どおりになる", () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const failures: string[] = [];
    let cases = 0;
    let skipped = 0;
    let notNotes = 0;
    const docs = samples();
    expect(docs.length).toBeGreaterThanOrEqual(5);
    for (const [name, doc] of docs) {
      for (const path of pathsOf(doc)) {
        for (const bad of BAD_VALUES) {
          cases++;
          const where = `${name} ${path.join(".")} = ${JSON.stringify(bad)}`;
          const mutated = withValue(doc, path, bad);
          if (!noteShaped(mutated)) {
            // ノートの形でなくなった JSON は修理しない（置き場に紛れた別のファイルを、空のノートに作り変えない）。
            // 断る（例外）か、そのまま返すかのどちらかで、一覧に出る形にはしない
            notNotes++;
            try {
              if (noteShaped(migrateToLatest(mutated as GraphiumDocument, "n1"))) failures.push(`${where} ノートの形に作り変えた`);
            } catch {
              // 断ってよい
            }
            continue;
          }
          try {
            const migrated = migrateToLatest(mutated as GraphiumDocument, "n1");
            const entry = tryBuildIndexEntry("n1", migrated, FILE);
            if (!entry) skipped++;
            const entryProblem = entry && problems(entrySchema, entry);
            if (entryProblem) failures.push(`${where} 索引 ${entryProblem}`);
            const process = buildProcessEntry("n1", migrated, FILE);
            const processProblem = process && problems(processSchema, process);
            if (processProblem) failures.push(`${where} 工程 ${processProblem}`);
          } catch (e) {
            failures.push(`${where} 例外 ${(e as Error).message}`);
          }
        }
      }
    }
    process.stdout.write(`[fuzz] documents=${docs.length} cases=${cases} skipped=${skipped} notNotes=${notNotes}\n`);
    expect(failures.slice(0, 20)).toEqual([]);
    // 空振りでないこと（ノートの形でなくなる変異も、ノートの形のままの変異も通っている）
    expect(notNotes).toBeGreaterThan(0);
    expect(cases - notNotes).toBeGreaterThan(notNotes);
  }, 300_000);

  it("控えの索引: どの欄に何が入っていても型どおりになる", () => {
    const { noteIndex } = buildCorpus();
    const rich = tryBuildIndexEntry("rich", migrateToLatest(structuredClone(RICH_DOC) as unknown as GraphiumDocument), FILE)!;
    const index = { ...noteIndex, notes: [rich, ...noteIndex.notes] };
    const clean = JSON.parse(JSON.stringify(index));
    // 正しい控えは何も変わらない
    expect(shapeIndex(clean)).toBe(clean);
    const paths = clean.notes.flatMap((_: unknown, i: number) =>
      pathsOf(clean.notes[i]).map((p) => ["notes", i, ...p] as Path),
    );
    const failures: string[] = [];
    for (const path of paths) {
      for (const bad of BAD_VALUES) {
        const shaped = shapeIndex(withValue(clean, path, bad));
        for (const entry of shaped?.notes ?? []) {
          const problem = problems(entrySchema, entry);
          if (problem) failures.push(`${path.join(".")} = ${JSON.stringify(bad)} ${problem}`);
        }
        if (failures.length > 20) break;
      }
    }
    expect(failures.slice(0, 20)).toEqual([]);
  }, 300_000);

  it("控えの工程の索引: どの欄に何が入っていても型どおりになる", () => {
    const entry = buildProcessEntry("rich", migrateToLatest(structuredClone(RICH_DOC) as unknown as GraphiumDocument), FILE);
    expect(entry).not.toBeNull();
    const clean = JSON.parse(JSON.stringify({ version: 1, updatedAt: "x", processes: [entry] }));
    expect(shapeProcessIndex(clean)).toBe(clean);
    const failures: string[] = [];
    for (const path of pathsOf(clean.processes[0])) {
      for (const bad of BAD_VALUES) {
        const shaped = shapeProcessIndex(withValue(clean, ["processes", 0, ...path], bad));
        for (const process of shaped?.processes ?? []) {
          const problem = problems(processSchema, process);
          if (problem) failures.push(`${path.join(".")} = ${JSON.stringify(bad)} ${problem}`);
        }
      }
    }
    expect(failures.slice(0, 20)).toEqual([]);
  }, 300_000);

  it("ブロック id で引く控えの、オブジェクトが元から持つ名前（constructor など）のキーは落とす", () => {
    const doc = JSON.parse(
      JSON.stringify(RICH_DOC).replace(
        '"labels":{"h1":"procedure"}',
        '"labels":{"__proto__":"x","constructor":"y","toString":"z","s1":5}',
      ),
    );
    const migrated = migrateToLatest(doc as GraphiumDocument);
    expect(Object.keys(migrated.pages[0].labels)).toEqual([]);
  });
});
